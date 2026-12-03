# PartyGo room entrance media

Source artwork was created for PartyGo. The aurora visual took inspiration from the
[NASA SVS ISS aurora time-lapse](https://svs.gsfc.nasa.gov/31281/).
The eclipse visual took inspiration from the [NASA SDO Video Toolkit](https://svs.gsfc.nasa.gov/14126/).
These files do not include those recordings, NASA logos or external audio. The four paid tiers use realistic tiger, cobra, scorpion and warrior foregrounds. The management scene starts with a dragon and then reveals an original winged white tiger. Camera shake and original sound effects use the same impact timings. All entrance clips are 10 seconds and have landscape and portrait renders.

Rebuild from the repository root:
```sh
python scripts/render-entry-videos.py entry-source/member-atlas.webp entry-source/management.webp --dragon entry-source/management-dragon.webp --creatures entry-source/creatures-atlas.webp --winged entry-source/management-winged-tiger.webp
python scripts/render-entry-sounds.py
```

## Live footage revision
The active entrance clips use moving camera footage. See [the asset credits](../room-entry-credits.html) for sources and permissions. Only finished compositions are stored here. The ARAS door and wing layers are effects over footage of an actual tiger walking; the dragon is not in that edit.
Use `python scripts/render-entry-footage.py <licensed-input-directory>` with the source files named in that script.
