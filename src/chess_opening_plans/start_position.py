"""Setup: checking a FEN and playing setup moves for both sides, before a play-out starts."""

import re
from dataclasses import dataclass

import chess


class BadFen(ValueError):
    """A FEN that cannot be a start position. The message is meant for the player."""


class IllegalSetupMove(ValueError):
    pass


# The reasons python-chess's board.status() can give, in the order the player should fix them.
_STATUS_REASONS = [
    (chess.STATUS_EMPTY, "the board is empty"),
    (chess.STATUS_NO_WHITE_KING, "White has no king"),
    (chess.STATUS_NO_BLACK_KING, "Black has no king"),
    (chess.STATUS_TOO_MANY_KINGS, "a side has more than one king"),
    (chess.STATUS_TOO_MANY_WHITE_PAWNS, "White has more than eight pawns"),
    (chess.STATUS_TOO_MANY_BLACK_PAWNS, "Black has more than eight pawns"),
    (chess.STATUS_PAWNS_ON_BACKRANK, "a pawn stands on the first or last rank"),
    (chess.STATUS_TOO_MANY_WHITE_PIECES, "White has more than sixteen pieces"),
    (chess.STATUS_TOO_MANY_BLACK_PIECES, "Black has more than sixteen pieces"),
    (chess.STATUS_BAD_CASTLING_RIGHTS, "the castling rights do not match the kings and rooks"),
    (chess.STATUS_INVALID_EP_SQUARE, "the en passant square is not possible"),
    (chess.STATUS_OPPOSITE_CHECK, "the side not to move is in check"),
    (chess.STATUS_TOO_MANY_CHECKERS, "the side to move is in check from too many pieces"),
    (chess.STATUS_IMPOSSIBLE_CHECK, "the check on the side to move cannot come from a legal move"),
]


def _needs_fixing(reason: str) -> BadFen:
    return BadFen(f"This FEN needs fixing: {reason}.")


def check_fen(fen: str) -> chess.Board:
    """The board for a FEN that can start a play-out, or BadFen with the reason.

    A FEN must have all six fields, describe a legal position, and leave the side to move a move.
    """
    fen = fen.strip()
    if len(fen.split()) != 6:
        raise _needs_fixing(
            "it must have all six fields (pieces, side to move, castling, en passant, "
            "halfmove clock, move number)"
        )
    try:
        board = chess.Board(fen)
    except ValueError as exc:
        # python-chess ends its message with the whole FEN, which the player already has.
        reason = re.sub(r":\s*'.*'$", "", str(exc)).replace("fen", "FEN")
        raise _needs_fixing(reason) from exc
    status = board.status()
    for flag, reason in _STATUS_REASONS:
        if status & flag:
            raise _needs_fixing(reason)
    if status != chess.STATUS_VALID:
        raise _needs_fixing("the position is not legal")
    if board.is_checkmate():
        raise _needs_fixing("the position is already checkmate")
    if board.is_stalemate():
        raise _needs_fixing("the position is already stalemate")
    return board


@dataclass(frozen=True)
class SetupBoard:
    fen: str
    turn: chess.Color
    sans: list[str]
    last_move: str | None
    legal_moves: list[str]
    check: bool
    game_over: str | None  # "checkmate" or "stalemate" when the setup moves ended the game


def setup_board(base_fen: str, moves: list[str]) -> SetupBoard:
    """The setup board after playing `moves` (UCI, both sides) from `base_fen`."""
    board = check_fen(base_fen)
    sans: list[str] = []
    for uci in moves:
        try:
            move = chess.Move.from_uci(uci)
        except ValueError as exc:
            raise IllegalSetupMove(uci) from exc
        if move not in board.legal_moves:
            raise IllegalSetupMove(uci)
        sans.append(board.san(move))
        board.push(move)
    game_over = (
        "checkmate" if board.is_checkmate() else "stalemate" if board.is_stalemate() else None
    )
    return SetupBoard(
        fen=board.fen(),
        turn=board.turn,
        sans=sans,
        last_move=moves[-1] if moves else None,
        legal_moves=[m.uci() for m in board.legal_moves],
        check=board.is_check(),
        game_over=game_over,
    )
