# Lathe Change-Gear Calculator

Visual simulator for the change-gear train of a metric mini lathe (module 1.5 gears, banjo pivoting on the gearbox input shaft, 6-position gearbox).

- **Setup** – pick driver, stud gear(s), output gear and gearbox position; see the resulting pitch, the gears drawn to scale on the banjo, and whether everything physically fits.
- **Find thread** – enter a pitch (mm) or TPI and get the closest achievable setups.
- **Chart** – every pitch the current gear set can make.
- **Machine** – gear inventory, module, gearbox factors and banjo geometry (saved in the browser).

`pitch = (Driver / A) × (B / Output) × K × gearbox factor`, with K = 4.8 mm reproducing the machine's thread plate.

Static site, no build step: open `index.html` or serve the folder.
