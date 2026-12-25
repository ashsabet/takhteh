# Takhteh: Persian backgammon for backgammon.ashkon.net

Three ways to play: against the computer (four levels), two players on one device, or two players on two devices with a link or six-letter code.

## Install on the Surface Book (Ubuntu + Apache)

### 1. Point the name at your server
Where ashkon.net's DNS is managed, add a record for `backgammon` just like the ones for your other subdomains: the same CNAME target, or the same A address. Check it:

```bash
dig +short backgammon.ashkon.net
dig +short ashkon.net            # should end in the same address
```

Ports 80 and 443 must reach Apache. If your other sites already work from outside, nothing needs changing.

### 2. Node.js 18 or newer

```bash
node --version
```

If it is missing or older than 18, install a current long-term version from NodeSource:

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x -o nodesource.sh
less nodesource.sh              # have a look before running it
sudo bash nodesource.sh && sudo apt install -y nodejs
```

### 3. Install the game
```bash
cd ~
git clone https://github.com/ashsabet/takhteh.git && cd takhteh
sudo bash deploy/install.sh
```

This copies the game to `/opt/takhteh`, starts a service called `takhteh` on 127.0.0.1:8137 (not reachable from outside), adds the Apache site, and restarts Apache. Your other sites blink for about a second.

`http://backgammon.ashkon.net` should now show the game.

### 4. Get the certificate

```bash
sudo certbot --apache -d backgammon.ashkon.net --redirect
```

Certbot proves you own the name over port 80, writes `/etc/apache2/sites-available/backgammon.ashkon.net-le-ssl.conf` with the certificate, and sends http visitors to https. Your existing certificates are not touched. Renewal is automatic; test it with:

```bash
sudo certbot renew --dry-run
```

### 5. Check it

```bash
curl https://backgammon.ashkon.net/health        # {"ok":true,"rooms":0}
```

Then open a two-device table and join from a phone on mobile data. That tests DNS, the router, the certificate and the live connection together.

### If something is wrong

| What you see | Where to look |
|---|---|
| "Service Unavailable" (503) | The game is not running: `sudo systemctl status takhteh`, `sudo journalctl -u takhteh -n 50` |
| Another of your sites appears | The Apache site is off: `sudo a2ensite backgammon.ashkon.net && sudo systemctl reload apache2` |
| Two-device games say "Connection lost" | `sudo a2enmod proxy_wstunnel && sudo systemctl restart apache2` |
| Certbot cannot connect | DNS has not spread yet, or port 80 is closed: repeat step 1 |
| Works on mobile data, not at home | The router does not loop back to its own public address. Add a local DNS record in Unifi: backgammon.ashkon.net to the server's local address |

**Update:** `cd ~/takhteh && git pull && sudo bash deploy/install.sh`. Games in progress survive.

**Remove:** `sudo systemctl disable --now takhteh; sudo a2dissite backgammon.ashkon.net; sudo systemctl reload apache2; sudo rm -r /opt/takhteh /etc/systemd/system/takhteh.service`

## The rules it plays

- No doubling cube. A win is 1 point, a mars (loser has borne nothing off) is 2. There is no triple.
- In the first game each side rolls one die; the higher starts and rolls again. After that the winner of the last game starts.
- **No hit and run at home:** a checker that hits in its own house stays there for the rest of the turn. Another checker may cover it.
- **No wasted pips:** when bearing off you may not shuffle a checker down first so that a large die is spent on a smaller point.
- Use both dice if you can. If only one can be played, play the higher.

The two house rules can be switched off under "House rules" on the start screen.

## Working on it

```bash
npm ci
npm start          # http://127.0.0.1:8137
npm test           # rules, engine, network and a full online match
```

There is no build step for the website: edit the files in `public/` and restart. If you change the rules, change both `public/js/rules.js` and `engine/engine.h`, run `make wasm` in `engine/`, and run the tests, which check that the two agree.

## How it is put together

| Folder | What is in it |
|---|---|
| `public/js/rules.js`, `game.js` | The rules and scoring, shared by browser and server |
| `public/js/ui.js`, `board.js` | The screens and the board |
| `public/ai/` | The trained network (`net.bin`) and the engine compiled for browsers (`engine.wasm`) |
| `server/server.js` | Web server and referee: it rolls the dice and checks every move of two-device games |
| `engine/` | The engine and the self-play trainer, in C++ |
| `test/` | `npm test` |

The computer player runs in the visitor's browser, so it puts no load on the Surface Book. It never sees the dice in advance. "Show best move" uses the same network to draw the strongest move on the board.

## The network, and training your own

| | |
|---|---|
| Inputs | 248 numbers: checkers on each point, plus pip counts, home points made, primes, escape chances and shots |
| Network for contact positions | 248 inputs, 256 and 32 hidden units, 3 outputs (win, win a mars, lose a mars) |
| Network for races | the same with 64 and 32 hidden units |
| Size | about 90,000 numbers, 361 KB |

It was trained only by playing itself, under the two house rules, on two cloud CPU cores with no graphics card:

1. `td`, 20 minutes: about a million games of temporal-difference learning, starting from random weights.
2. `look`, about 45 minutes: each position is re-scored by trying all 21 rolls, and the network learns that better score.

Measured strength. GNU Backgammon, looking two rolls ahead, judged hundreds of decisions in games played by standard rules (it does not know the Persian ones). Figures are thousandths of a point lost per decision, so lower is better:

| Player | Average loss | Decisions |
|---|---|---|
| World class level (looks two rolls ahead) | 1.2 | 500 |
| GNU Backgammon without look-ahead, for comparison | 2.3 | 500 |
| The network without look-ahead | 4.8 | 500 |
| Advanced level | 7.8 | 300 |
| Intermediate level | 17.0 | 300 |
| Beginner level | 45.5 | 300 |

### On the Windows desktop
Use Ubuntu inside WSL (`wsl --install -d Ubuntu` in an administrator PowerShell):

```bash
sudo apt install -y git clang lld make
cd ~ && git clone https://github.com/ashsabet/takhteh.git && cd takhteh/engine
make train
./train td   30 28 td512.bin --hidden 512           # 30 minutes, 28 threads, from scratch
./train look 90 28 net512.bin td512.bin             # refine it for 90 minutes
./train match 2000000 28 net512.bin 0 ../public/ai/net.bin 0     # yours against the current one
```

`--hidden` sets the first-layer size of a new network: any multiple of 64 up to 512. `look` keeps the size of the network it starts from, and `match` can compare different sizes. The website reads any of these sizes too.

The last line prints points per game for the first network, then the margin of luck. Positive means the first is stronger, but only trust a result at least twice the margin. A repeat uses the same dice, so play more games instead.

To use a new network, copy it over `public/ai/net.bin`, run `npm test`, and install as usual. To go above 512 units, raise `MAX_HIDDEN` in `engine.h`, then run `make train` and `make wasm`. The other thing to try is new inputs in `features()`.

## License

MIT, see `LICENSE`. The fonts in `public/fonts/` (Markazi Text and Vazirmatn) have their own SIL Open Font License, included beside them.
