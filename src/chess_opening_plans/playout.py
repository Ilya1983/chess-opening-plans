"""A play-out: one game from a start position against Maia, until it ends by rule or by End."""

import random
from dataclasses import dataclass, field
from typing import Literal, Protocol

import chess

from chess_opening_plans.move_choice import choose_move


class MoveModel(Protocol):
    def probabilities(
        self, board: chess.Board, level: int, opponent_rating: int
    ) -> dict[str, float]:
        """Probability of every legal move (UCI) for the side to move, at the given ratings."""
        ...


class IllegalMove(ValueError):
    pass


class NotPlayersTurn(RuntimeError):
    pass


class CannotDoThat(RuntimeError):
    """A control that does not apply to the play-out now. The message is for the player."""


@dataclass(frozen=True)
class PlayedMove:
    uci: str
    san: str
    by: Literal["player", "maia"]
    level: int  # the level in force when the move was played


@dataclass(frozen=True)
class Outcome:
    result: str  # "1-0", "0-1", "1/2-1/2", or "*" when the player ended it
    reason: str


_TERMINATION_NAMES = {
    chess.Termination.CHECKMATE: "checkmate",
    chess.Termination.STALEMATE: "stalemate",
    chess.Termination.INSUFFICIENT_MATERIAL: "insufficient material",
    chess.Termination.SEVENTYFIVE_MOVES: "seventy-five-move rule",
    chess.Termination.FIVEFOLD_REPETITION: "fivefold repetition",
    chess.Termination.FIFTY_MOVES: "fifty-move rule",
    chess.Termination.THREEFOLD_REPETITION: "threefold repetition",
}


def position_key(board: chess.Board) -> str:
    """The position without move counters: pieces, side to move, castling, en passant."""
    return board.epd()


@dataclass
class PlayOut:
    model: MoveModel
    start_fen: str
    player_color: chess.Color
    level: int
    opponent_rating_override: int | None
    rng: random.Random
    board: chess.Board = field(init=False)
    moves: list[PlayedMove] = field(default_factory=list)
    tried: dict[str, set[str]] = field(default_factory=dict)
    outcome: Outcome | None = None

    def __post_init__(self) -> None:
        self.board = chess.Board(self.start_fen)

    @classmethod
    def start(
        cls,
        model: MoveModel,
        *,
        fen: str,
        player_color: chess.Color,
        level: int,
        opponent_rating: int | None,
        rng: random.Random,
    ) -> "PlayOut":
        playout = cls(model, fen, player_color, level, opponent_rating, rng)
        playout._check_end()
        if playout.outcome is None and playout.board.turn != player_color:
            playout._maia_move()
        return playout

    @property
    def opponent_rating(self) -> int:
        return (
            self.opponent_rating_override
            if self.opponent_rating_override is not None
            else self.level
        )

    @property
    def players_turn(self) -> bool:
        return self.outcome is None and self.board.turn == self.player_color

    @property
    def can_takeback(self) -> bool:
        """A takeback needs a player's move to undo, and never undoes Maia's opening move."""
        return self.outcome is None and any(m.by == "player" for m in self.moves)

    @property
    def can_reroll(self) -> bool:
        """Maia made the last move, and had another move to choose from.

        It works after the end too, when Maia's own move ended the play-out.
        """
        if not self.moves or self.moves[-1].by != "maia":
            return False
        if self.outcome is not None and self.outcome.result == "*":
            return False
        before = self.board.copy()
        before.pop()
        return before.legal_moves.count() > 1

    def player_move(self, uci: str, ply: int | None = None) -> None:
        """Play the player's move, then Maia's reply unless the game is over.

        With `ply`, the move is played in the position after the first `ply` moves, and the
        later moves are discarded.
        """
        if ply is not None and not 0 <= ply <= len(self.moves):
            raise CannotDoThat(f"There is no position after {ply} moves.")
        if self.outcome is not None:
            raise CannotDoThat("The play-out has ended.")
        board = self.board.copy()
        for _ in range(len(self.moves) - (len(self.moves) if ply is None else ply)):
            board.pop()
        if board.turn != self.player_color:
            raise NotPlayersTurn("It is not the player's turn.")
        try:
            move = chess.Move.from_uci(uci)
        except ValueError as exc:
            raise IllegalMove(uci) from exc
        if move not in board.legal_moves:
            raise IllegalMove(uci)
        if ply is not None:
            self._truncate(ply)
        self._push(move, "player")
        if self.outcome is None:
            self._maia_move()

    def takeback(self) -> None:
        """Undo the player's last move and Maia's reply to it, if there was one."""
        if not self.can_takeback:
            raise CannotDoThat("There is no move of yours to take back.")
        last_player = max(i for i, m in enumerate(self.moves) if m.by == "player")
        self._truncate(last_player)

    def reroll(self) -> None:
        """Replace Maia's last move with a move it has not yet played in that position."""
        if not self.can_reroll:
            raise CannotDoThat("Maia's last move cannot be rerolled now.")
        replaced = self.moves[-1].uci
        self._truncate(len(self.moves) - 1)
        self.outcome = None
        self._maia_move(exclude=replaced)

    def set_level(self, level: int) -> None:
        """Change the level; it applies from Maia's next move."""
        if self.outcome is not None:
            raise CannotDoThat("The level cannot change after the play-out has ended.")
        self.level = level

    def restarted(self, *, other_color: bool = False, rng: random.Random) -> "PlayOut":
        """A new play-out from the same start position, level, and override, with a fresh memory."""
        color = not self.player_color if other_color else self.player_color
        return PlayOut.start(
            self.model,
            fen=self.start_fen,
            player_color=color,
            level=self.level,
            opponent_rating=self.opponent_rating_override,
            rng=rng,
        )

    def end(self) -> None:
        if self.outcome is None:
            self.outcome = Outcome("*", "ended by the player")

    def can_continue_from(self, ply: int) -> bool:
        """The play-out has ended, and in the position after `ply` moves the player is to move
        in a game that is not over."""
        if self.outcome is None or not 0 <= ply <= len(self.moves):
            return False
        board = self.board.copy()
        for _ in range(len(self.moves) - ply):
            board.pop()
        return board.turn == self.player_color and board.outcome(claim_draw=True) is None

    def continue_from(self, ply: int) -> None:
        """Reopen the ended play-out at the position after `ply` moves, discarding the later
        moves. Color, level, and Maia's reroll memory stay."""
        if not self.can_continue_from(ply):
            raise CannotDoThat("You cannot continue the play-out from that position.")
        self._truncate(ply)

    def _truncate(self, ply: int) -> None:
        while len(self.moves) > ply:
            self.moves.pop()
            self.board.pop()
        self.outcome = None

    def _maia_move(self, exclude: str | None = None) -> None:
        """Maia's move, drawn from the moves not yet tried in this position.

        Once every move was tried, the memory for the position starts over, keeping only
        `exclude` (the move a reroll replaces) so a reroll always changes the move.
        """
        key = position_key(self.board)
        tried = self.tried.setdefault(key, set())
        probs = self.model.probabilities(self.board, self.level, self.opponent_rating)
        if all(m in tried for m in probs):
            tried.clear()
            if exclude is not None:
                tried.add(exclude)
        uci = choose_move(probs, tried, self.rng)
        tried.add(uci)
        self._push(chess.Move.from_uci(uci), "maia")

    def _push(self, move: chess.Move, by: Literal["player", "maia"]) -> None:
        san = self.board.san(move)
        self.board.push(move)
        self.moves.append(PlayedMove(move.uci(), san, by, self.level))
        self._check_end()

    def _check_end(self) -> None:
        outcome = self.board.outcome(claim_draw=True)
        if outcome is not None:
            self.outcome = Outcome(outcome.result(), _TERMINATION_NAMES[outcome.termination])
