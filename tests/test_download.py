import pytest

from blundersense import download, players

BLOCK = bytes.fromhex("28b52ffd")


def test_finds_the_first_real_block():
    marker = download.MARKER + (999).to_bytes(4, "little")
    decoy = download.MARKER + b"not a block"
    data = b"tail of an older block" + decoy + marker + BLOCK + b"payload"
    start = download.first_block(data)
    assert data[start:] == BLOCK + b"payload"
    assert download.first_block(b"nothing here") is None


def test_offsets_cover_the_file_and_stay_inside_it():
    starts = download.offsets(1000, 5, 100)
    assert starts == [0, 225, 450, 675, 900]
    assert download.offsets(50, 1, 100) == [0]


def test_player_url_rejects_anything_that_is_not_a_username():
    assert "analysed=true" in players.url_for("Some_Name-1", 10)
    for bad in ["../admin", "a b", "x?max=1", ""]:
        with pytest.raises(ValueError, match="not a Lichess username"):
            players.url_for(bad, 10)
