move.wav and capture.wav are short cuts from recordings of real chess pieces on Freesound. Both
recordings are under CC0 1.0 (public domain dedication,
https://creativecommons.org/publicdomain/zero/1.0/), so nothing here needs a license file.

Both were cut from Freesound's HQ preview of the recording, decoded at 44.1 kHz, mixed to mono,
and written as 16-bit WAV. Each is 0.4 s long and ends in an 80 ms linear fade-out. They are WAV,
not MP3, because an MP3 encoder adds silence before the click, which would delay every sound.

move.wav
  Source:  "Chess Pieces Move (Close)" by JJTaynos
           https://freesound.org/people/JJTaynos/sounds/733927/
  License: CC0 1.0
  Cut:     from 43.899 s (sample 1935952), 0.4 s, gain x4.568 so its peak matches the
           move sound of Lichess's SFX set that the app used before

capture.wav
  Source:  "Chess Pieces" by MattyCauldron
           https://freesound.org/people/MattyCauldron/sounds/765866/
  License: CC0 1.0
  Cut:     from 10.700 s (sample 471888), 0.4 s, gain x12

The page plays both at volume 0.6 (SOUND_VOLUME in web/src/main.ts).
