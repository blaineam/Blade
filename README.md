<p align="center">
  <a href="https://wemiller.com/tools/blade/"><img src="docs/readme/icon.png" width="128" height="128" alt="Blade's icon"></a>
</p>

<h1 align="center">Blade</h1>

<p align="center"><b>Every web tool, sharp and private.</b></p>

<p align="center">
  <a href="https://wemiller.com/tools/blade/"><img src="docs/readme/open.png" height="44" alt="Open Blade in your browser"></a>&nbsp;
  <a href="https://github.com/blaineam/Blade/releases/latest"><img src="docs/readme/download.png" height="44" alt="Get Blade for Android"></a>
</p>

<p align="center">
  <img src="docs/readme/hero.webp" width="100%" alt="Blade's home page with its search box and categories, and the Forge, where four steps turn a messy shopping list into a tidy one">
</p>

You just need to turn a HEIC into a JPG. The first site wants your email. The second wants to show you eleven ads and a video. The third one has your photo now, and who knows for how long.

Blade is the tab you keep instead. It has more than 900 small tools, and every one of them runs in your own browser. Your files never leave your device, because there is nowhere for them to go.

## What's in the drawer

- **Files into other files.** Pictures, documents, spreadsheets, sound, video, fonts, maps and archives. Drop something in, and Blade shows what it can become.
- **The odd jobs.** Sort a list, compare two texts, tidy some JSON, make a QR code, pick colors, convert units, work out a time zone.
- **A checkup for your website.** Get a report card for a whole site, and find out about broken links and pages that are hard to read for some people.
- **Tools that hold hands.** Chain a few together, and the result of one goes into the next. We call that a Blade. Share it as a link, or start it from Apple Shortcuts.
- **Airplane mode.** Save Blade for offline use, and it works without a connection. It speaks nine languages, too.

## Get it

[Open Blade](https://wemiller.com/tools/blade/). That's the whole installation. Every tool on the website is free, with no ads, no account and no tracking.

There's also [an app for Android](https://github.com/blaineam/Blade/releases/latest), version 8 or later. Most tools in it are free, and an optional Blade Pro plan adds the rest. If you aren't sure which file you need, take the one that ends in `arm64-v8a.apk`.

## Build it yourself

You need [Node.js](https://nodejs.org/). Our own checks use version 24.

```sh
git clone https://github.com/blaineam/Blade.git
cd Blade
npm ci
npm run build
npm run serve
```

Is there a tool missing? [Adding a tool](docs/TOOL-API.md) shows how, and [translating Blade](docs/TRANSLATING.md) is just as welcome. [The Blade guide](docs/GUIDE.md) covers every group of tools and how to write a Blade by hand, and [Building and testing](docs/BUILDING.md) has the rest.

## Lend a hand

Bugs, ideas and pull requests are all welcome. [Open an issue](https://github.com/blaineam/Blade/issues), or read [how to contribute](CONTRIBUTING.md) first. We keep things friendly here, and the [code of conduct](CODE_OF_CONDUCT.md) says how. For a security problem, please use **Report a vulnerability** on the Security tab.

## License

Blade is free software under the [GNU AGPL, version 3 or later](LICENSE). Read it, change it, share it and run your own copy, as long as you pass the same freedoms on, to the people who use your copy online too.

The name, icon and artwork stay with Blade, and [TRADEMARKS.md](TRADEMARKS.md) explains what that means for a fork. Versions shared before December 31, 2026 were MIT licensed and stay that way, and [that license](LICENSES/MIT.txt) is kept here.

It stands on a lot of good open-source work, and each of those projects keeps its own license. The lists are [here for the website](https://wemiller.com/tools/blade/licenses.txt) and [here for the apps](THIRD-PARTY.md).

<p align="center"><sub>Made by <a href="https://wemiller.com">Blaine Miller</a>, along with <a href="https://wemiller.com/apps/">a whole family of apps</a>.</sub></p>
