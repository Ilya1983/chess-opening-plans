"""Maia-3 behind one call: the probability of every legal move at a level and opponent rating.

Maia-3 is used as a library, not through its UCI engine, because the UCI engine prints only the
top moves without probabilities ("Maia model and runtime for levels 1000 to 2200").
"""

from collections import deque

import chess
import torch
from maia3.dataset import get_historical_tokens, get_legal_moves_mask, tokenize_board
from maia3.model_registry import resolve_checkpoint_path
from maia3.uci import load_model, parse_args
from maia3.utils import get_all_possible_moves, mirror_move

MODEL_NAME = "maia3-23m"


class Maia:
    def __init__(
        self,
        model_name: str = MODEL_NAME,
        revision: str | None = None,
        local_files_only: bool = False,
    ):
        cfg = parse_args(
            ["--model", model_name, "--device", "cpu", "--no-use-amp", "--use-uci-history"]
        )
        cfg.checkpoint_path = resolve_checkpoint_path(
            cfg.model_spec,
            checkpoint_filename=cfg.checkpoint_filename,
            cache_dir=cfg.cache_dir,
            revision=revision or cfg.revision,
            local_files_only=local_files_only,
            force_download=False,
            token=cfg.hf_token,
        )
        self._cfg = cfg
        self._model = load_model(cfg)
        all_moves = get_all_possible_moves()
        self._index_of = {m: i for i, m in enumerate(all_moves)}
        self._move_at = dict(enumerate(all_moves))

    @torch.no_grad()
    def probabilities(
        self, board: chess.Board, level: int, opponent_rating: int
    ) -> dict[str, float]:
        """Probability of every legal move (UCI) for the side to move, summing to 1."""
        # Maia3-23M ignores the clock arguments: its preset has include_time_info=False and the
        # model drops the clock columns before its first layer, so tuning them changes nothing.
        tokens = get_historical_tokens(
            self._history(board), self._cfg, base=0.0, inc=0.0, clk_left_before=0.0, clk_ponder=0.0
        ).unsqueeze(0)
        logits = self._model(
            tokens,
            torch.tensor([level], dtype=torch.long),
            torch.tensor([opponent_rating], dtype=torch.long),
        )[0][0].float()
        mask = get_legal_moves_mask(board, self._index_of)
        probs = torch.softmax(logits.masked_fill(~mask, float("-inf")), dim=-1)
        result: dict[str, float] = {}
        for idx in torch.nonzero(mask).flatten().tolist():
            uci = self._move_at[idx]
            # The model sees the board from the side to move, mirrored when Black moves.
            if board.turn == chess.BLACK:
                uci = mirror_move(uci)
            result[uci] = probs[idx].item()
        return result

    def _history(self, board: chess.Board) -> deque:
        """Tokenized positions up to the current one, at most the model's history length."""
        replay = board.root()
        history: deque = deque(maxlen=self._cfg.history)
        history.append(tokenize_board(replay))
        for move in board.move_stack:
            replay.push(move)
            history.append(tokenize_board(replay))
        return history
