"""Generate the One Half light/dark artboards from the shared templates.

Palette: One Half by Son A. Pham, https://github.com/sonph/onehalf (MIT).
Values marked "derived" are not in the scheme; they were added so that text
passes 4.5:1 and surfaces separate. Icons: Lucide (ISC), read from the
lucide-static package and inlined; the bot avatars are drawn here.

Template syntax, expanded in this order:
  [[css]] [[nav]]            shared partials
  [[dock]] [[bar]] ...       shared style strings (STYLES): the root, the floating header, cards, rows, fields
  [[switch key|label]]       a switch bound to the holes key.on, key.toggle, key.bg, key.ring, key.knob, key.move
  [[swjs]]                   the script lines that make those holes (sw, flip)
  [[segjs]]                  the script line behind a segmented control (seg)
  [[icon name size sw col]]  inline SVG; col is an optional colour token
  [[face name size]]         a Bot face, in the One Half colours of the theme (see face_colors)
  [[token]]                  a theme value, a link to another board (to_<stem>) or a value of the screen
"""
import colorsys
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent
TPL = ROOT / "tpl"
OUT = ROOT / "project"
LUCIDE = ROOT / "node_modules" / "lucide-static" / "icons"
SIMPLE = ROOT / "node_modules" / "simple-icons"
TABLER = ROOT / "node_modules" / "@tabler" / "icons" / "icons" / "outline"
FACES = ROOT / "faces"             # blobatar renders (MIT), the generator Hermes uses for its default Bot faces


def rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))


def mix(top: str, base: str, alpha: float) -> str:
    """`top` at `alpha` over `base`, as a hex colour."""
    return "#" + "".join(
        f"{round(b + (t - b) * alpha):02X}" for t, b in zip(rgb(top), rgb(base))
    )


def luminance(value: str) -> float:
    def channel(c: int) -> float:
        c /= 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (channel(c) for c in rgb(value))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a: str, b: str) -> float:
    hi, lo = sorted((luminance(a), luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def theme(name: str, base: dict, tint: float) -> dict:
    t = dict(base)
    for hue in ("red", "green", "yellow", "blue", "magenta", "cyan"):
        t[hue + "_t"] = mix(t[hue], t["bg"], tint)      # derived: avatar and status tints
    r, g, b = rgb(t["bg"])
    t["bg0"] = f"rgba({r}, {g}, {b}, 0)"
    t["theme"] = name
    return t


THEMES = {
    "Light": theme("ライト", {
        "bg": "#FAFAFA",           # background
        "surface": "#FFFFFF",      # derived: floating surfaces
        "fill": "#F0F0F0",         # cursor_line
        "fill2": "#F0F0F0",        # cursor_line, on surface
        "seg": "#F0F0F0",          # segmented control: the track
        "seg0": "#F0F0F0",         # segmented control: the track on the page background
        "segon": "#FFFFFF",        # segmented control: the chosen segment, raised
        "codebg": "#F4F4F5",       # derived: command block on surface
        "codebg0": "#F4F4F5",      # derived: code block on the page background
        "navpill": "#EBEBEC",      # derived
        "line": "rgba(56, 58, 66, 0.09)",
        "fg": "#383A42",           # foreground
        "fg2": "#666974",          # derived: secondary text, 4.8:1 on fill
        "inv": "#383A42",
        "invfg": "#FAFAFA",
        "invfg2": "#C5C8D0",       # derived: secondary text on inv
        "blue": "#0184BC",
        "yellow": "#C18401",
        "green": "#50A14F",
        "red": "#E45649",
        "magenta": "#A626A4",
        "cyan": "#0997B3",
        "badge": "#BFCEFF",        # selection
        "warnbg": "#F3EAD7",       # derived: yellow 14% on background
        "warnfg": "#383A42",
        "elev": "0 0 0 1px rgba(56, 58, 66, 0.07), 0 1px 2px rgba(56, 58, 66, 0.05), 0 6px 20px rgba(56, 58, 66, 0.09)",
        "elev2": "0 0 0 1px rgba(56, 58, 66, 0.07), 0 2px 6px rgba(56, 58, 66, 0.06), 0 18px 44px rgba(56, 58, 66, 0.18)",
        "scrim": "rgba(40, 44, 52, 0.34)",      # derived: behind the drawer, a sheet or a dialog
    }, tint=0.14),
    "Dark": theme("ダーク", {
        "bg": "#282C34",           # background
        "surface": "#313640",      # cursor_line
        "fill": "#353B45",         # derived: between cursor_line and selection
        "fill2": "#3E4451",        # derived: fill on surface
        "seg": "#282C34",          # segmented control: the track, a well in the surface
        "seg0": "#21252B",         # derived: the track on the page background, a well one step darker
        "segon": "#3E4451",        # segmented control: the chosen segment, raised
        "codebg": "#282C34",       # background: the command block reads as an editor pane
        "codebg0": "#21252B",      # derived: darker than the background, so a code block in a reply reads as a well
        "navpill": "#3A404B",      # derived
        "line": "#3E4451",
        "fg": "#DCDFE4",           # foreground
        "fg2": "#ABB2BF",          # derived: secondary text
        "inv": "#DCDFE4",
        "invfg": "#282C34",
        "invfg2": "#4B5263",       # derived: secondary text on inv
        "blue": "#61AFEF",
        "yellow": "#E5C07B",
        "green": "#98C379",
        "red": "#E06C75",
        "magenta": "#C678DD",
        "cyan": "#56B6C2",
        "badge": "#3A5670",        # derived: blue 32% on background
        "warnbg": "#4E4A42",       # derived: yellow 20% on background
        "warnfg": "#E5C07B",
        "elev": "0 0 0 1px #3E4451, 0 1px 2px rgba(0, 0, 0, 0.24), 0 8px 24px rgba(0, 0, 0, 0.28)",
        "elev2": "0 0 0 1px #474E5D, 0 2px 6px rgba(0, 0, 0, 0.30), 0 18px 44px rgba(0, 0, 0, 0.48)",
        "scrim": "rgba(0, 0, 0, 0.50)",         # derived: behind the drawer, a sheet or a dialog
    }, tint=0.22),
}

# Text pairs that must reach 4.5:1 (foreground token, background token).
TEXT_PAIRS = [
    ("fg", "bg"), ("fg", "surface"), ("fg", "fill"), ("fg", "fill2"), ("fg", "codebg"), ("fg", "navpill"),
    ("fg", "segon"), ("fg2", "seg"), ("fg2", "seg0"),
    ("fg2", "bg"), ("fg2", "surface"), ("fg2", "fill"), ("fg2", "codebg"), ("fg", "codebg0"), ("fg2", "codebg0"),
    ("invfg", "inv"), ("invfg2", "inv"), ("fg", "badge"), ("warnfg", "warnbg"), ("fg", "blue_t"),
]

CSS = """body{margin:0}
button{font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;cursor:pointer;text-align:left;-webkit-tap-highlight-color:transparent}
input,textarea{font:inherit;color:inherit;background:none;border:0;outline:0;padding:0;margin:0;min-width:0}
textarea{display:block;resize:none;scrollbar-width:none}textarea::-webkit-scrollbar{display:none}
input::placeholder,textarea::placeholder{color:[[fg2]];opacity:1}
a{color:[[fg2]];text-decoration:none;-webkit-tap-highlight-color:transparent}a:hover{color:[[fg]]}
h1,h2,h3,p,ol,ul,li,dl,dt,dd{margin:0}
ol,ul{list-style:none;padding:0}
code{font-family:'Geist Mono',ui-monospace,'Roboto Mono',Menlo,monospace}
button:focus-visible,a:focus-visible{outline:2px solid [[blue]];outline-offset:2px}
.hm-tap{transition:transform .12s ease,opacity .12s ease}.hm-tap:active{transform:scale(.96);opacity:.8}
.hm-row{transition:background-color .12s ease}.hm-row:active{background-color:[[fill]]}
.hm-scroll{scrollbar-width:none}.hm-scroll::-webkit-scrollbar{display:none}
@keyframes hm-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.7)}}
@keyframes hm-spin{to{transform:rotate(360deg)}}
@keyframes hm-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes hm-pop{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:none}}
@keyframes hm-wave{0%,100%{transform:scaleY(.28)}50%{transform:scaleY(1)}}
@keyframes hm-blink{0%,49%{opacity:1}50%,100%{opacity:0}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}"""

# Shared style strings. A template writes [[name]]; theme tokens inside are filled afterwards.
#
# The bottom chrome floats over the screen: the list or the conversation runs on beneath it.
#   dock    input bar, then tabs (the roots of the Chat and Bot tabs): 138px = 8 + 52 bar + 6 + 56 tabs + 16
#   dockb   input bar alone (a conversation one level in): 76px = 8 + 52 + 16
#   dockt   tabs alone (the Connectors tab): 86px = 14 + 56 + 16
# Its backing is clear down to the upper part of the bar and solid from the bar's foot: content shows through the top
# of the bar, then is gone before the tabs. Content ends with [[dockpad]] / [[dockbpad]] / [[docktpad]] of room.
FONT = "Geist, 'Hiragino Sans', 'Noto Sans JP', 'Noto Sans CJK JP', 'Yu Gothic UI', Meiryo, sans-serif"
STYLES = {
    "root": ("position: relative; width: 393px; height: 786px; box-sizing: border-box; display: flex; "
             "flex-direction: column; overflow: hidden; background: [[bg]]; color: [[fg]]; "
             f"font-family: {FONT}; line-break: strict; padding-top: 28px"),
    # the floating header: three slots, 44px controls on a backing that fades out
    "header": ("position: absolute; z-index: 3; top: 0; left: 0; right: 0; height: 92px; box-sizing: border-box; "
               "padding: 34px 12px 0; display: flex; align-items: flex-start; justify-content: space-between; "
               "background: linear-gradient([[bg]] 82%, [[bg0]]); pointer-events: none"),
    "circle": ("pointer-events: auto; flex: none; width: 44px; height: 44px; border-radius: 22px; "
               "background: [[surface]]; box-shadow: [[elev]]; color: [[fg]]; display: flex; align-items: center; "
               "justify-content: center"),
    "circleinv": ("pointer-events: auto; flex: none; width: 44px; height: 44px; border-radius: 22px; "
                  "background: [[inv]]; box-shadow: [[elev]]; color: [[invfg]]; display: flex; align-items: center; "
                  "justify-content: center"),
    "hpill": ("pointer-events: auto; flex: none; height: 44px; box-sizing: border-box; border-radius: 22px; "
              "background: [[surface]]; box-shadow: [[elev]]; color: [[fg]]; display: flex; align-items: center"),
    "hact": ("pointer-events: auto; flex: none; height: 44px; box-sizing: border-box; padding: 0 18px; "
             "border-radius: 22px; background: [[inv]]; box-shadow: [[elev]]; color: [[invfg]]; font-size: 15px; "
             "font-weight: 600; display: flex; align-items: center; justify-content: center"),
    "hactoff": ("pointer-events: auto; flex: none; height: 44px; box-sizing: border-box; padding: 0 18px; "
                "border-radius: 22px; background: [[fill]]; color: [[fg2]]; font-size: 15px; font-weight: 600; "
                "display: flex; align-items: center; justify-content: center; cursor: default"),
    "htitle": ("position: absolute; left: 68px; right: 68px; top: 34px; height: 44px; display: flex; "
               "align-items: center; justify-content: center; gap: 8px; font-size: 17px; font-weight: 600; "
               "line-height: 24px; white-space: nowrap; pointer-events: none"),
    "hspace": "flex: none; width: 44px; height: 44px",
    "scroll": "flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column",
    # grouped rows on a floating surface, as the approval card is
    "card": ("flex: none; border-radius: 22px; background: [[surface]]; box-shadow: [[elev]]; display: flex; "
             "flex-direction: column; overflow: hidden"),
    "row": ("flex: none; width: 100%; min-height: 52px; box-sizing: border-box; padding: 0 16px; display: flex; "
            "align-items: center; gap: 12px; font-size: 16px; line-height: 22px; color: [[fg]]"),
    "sep": "flex: none; height: 1px; margin: 0 16px 0 48px; background: [[line]]",      # under a row with an icon
    "sep0": "flex: none; height: 1px; margin: 0 16px; background: [[line]]",
    "val": "flex: none; font-size: 14px; line-height: 20px; color: [[fg2]]",
    "lab": "flex: none; font-size: 13px; font-weight: 600; line-height: 20px; color: [[fg2]]",
    "sect": ("flex: none; height: 40px; box-sizing: border-box; padding: 4px 16px 0; display: flex; "
             "align-items: center; font-size: 13px; font-weight: 600; color: [[fg2]]"),
    "field": ("flex: none; height: 52px; box-sizing: border-box; padding: 0 16px; border-radius: 16px; "
              "background: [[surface]]; box-shadow: [[elev]]; display: flex; align-items: center; gap: 10px; "
              "font-size: 16px"),
    "primary": ("flex: none; height: 52px; border-radius: 26px; background: [[inv]]; color: [[invfg]]; "
                "font-size: 16px; font-weight: 600; display: flex; align-items: center; justify-content: center; "
                "gap: 8px"),
    "popover": ("position: absolute; z-index: 6; box-sizing: border-box; padding: 6px; border-radius: 22px; "
                "background: [[surface]]; box-shadow: [[elev2]]; display: flex; flex-direction: column; "
                "animation: hm-pop .14s ease"),
    "poprow": ("flex: none; height: 48px; padding: 0 12px; border-radius: 16px; display: flex; align-items: center; "
               "gap: 12px; font-size: 15px; font-weight: 500; color: [[fg]]"),
    "veil": "position: absolute; inset: 0; z-index: 5; cursor: default",      # closes what is open above it
    "dock": ("position: absolute; z-index: 2; left: 0; right: 0; bottom: 0; box-sizing: border-box; "
             "padding-bottom: 16px; display: flex; flex-direction: column; pointer-events: none; "
             "background: linear-gradient([[bg0]] 22px, [[bg]] 58px)"),
    "dockb": ("position: absolute; z-index: 2; left: 0; right: 0; bottom: 0; box-sizing: border-box; "
              "padding-bottom: 10px; display: flex; flex-direction: column; pointer-events: none; "
              "background: linear-gradient([[bg0]] 22px, [[bg]] 58px)"),
    "dockt": ("position: absolute; z-index: 2; left: 0; right: 0; bottom: 0; box-sizing: border-box; "
              "padding: 14px 0 16px; display: flex; flex-direction: column; pointer-events: none; "
              "background: linear-gradient([[bg0]], [[bg]] 18px)"),
    "bar": ("pointer-events: auto; flex: none; height: 52px; margin: 8px 12px 6px; box-sizing: border-box; "
            "padding: 0 4px; border-radius: 26px; background: [[surface]]; "
            "box-shadow: [[elev]]; display: flex; align-items: center"),
    "dockpad": "146px",
    "dockbpad": "84px",
    "docktpad": "92px",
    # --- parts shared by the second round of screens ---
    # a bottom sheet or a dialog: [[shade]] dims the screen behind it and closes it on tap
    "shade": "position: absolute; inset: 0; z-index: 7; background: [[scrim]]; cursor: default; animation: hm-in .14s ease",
    "sheet": ("position: absolute; z-index: 8; left: 0; right: 0; bottom: 0; box-sizing: border-box; "
              "padding: 10px 16px 20px; border-radius: 28px 28px 0 0; background: [[surface]]; box-shadow: [[elev2]]; "
              "display: flex; flex-direction: column; animation: hm-in .2s ease"),
    "grab": "flex: none; align-self: center; width: 36px; height: 4px; border-radius: 2px; background: [[fill2]]",
    "sheettitle": "flex: 1; min-width: 0; padding-left: 4px; font-size: 18px; font-weight: 600; line-height: 26px",
    # the round close button of a sheet: a 44px target around a 32px disc ([[xdisc]] goes on the inner span)
    "xhit": "flex: none; width: 44px; height: 44px; margin-right: -6px; display: flex; align-items: center; justify-content: center",
    "xdisc": "width: 32px; height: 32px; border-radius: 16px; background: [[fill2]]; display: flex; align-items: center; justify-content: center",
    "dialog": ("position: absolute; z-index: 8; left: 28px; right: 28px; box-sizing: border-box; padding: 22px 20px 16px; "
               "border-radius: 28px; background: [[surface]]; box-shadow: [[elev2]]; display: flex; flex-direction: column; "
               "gap: 8px; animation: hm-pop .16s ease"),      # add top: …px
    "dialogtitle": "font-size: 18px; font-weight: 600; line-height: 26px; [[jp]]",
    "dialogbody": "font-size: 14px; line-height: 22px; color: [[fg2]]; [[jp]]",
    # buttons: [[secondary]] and [[danger]] are 48px pills (cancel / delete); [[primary]] is the 52px main action
    "secondary": ("flex: 1; height: 48px; border-radius: 24px; background: [[fill2]]; color: [[fg]]; font-size: 15px; "
                  "font-weight: 600; display: flex; align-items: center; justify-content: center; gap: 6px; text-align: center"),
    "danger": ("flex: 1; height: 48px; border-radius: 24px; background: [[red_t]]; color: [[fg]]; font-size: 15px; "
               "font-weight: 600; display: flex; align-items: center; justify-content: center; gap: 6px; text-align: center"),
    # a small action in a row: a 44px target ([[pillhit]] on the button) around a 36px pill ([[pill]] on the inner span;
    # [[pill2]] when the row sits on a card)
    "pillhit": "flex: none; height: 44px; display: flex; align-items: center",
    "pill": ("height: 36px; padding: 0 14px; border-radius: 18px; background: [[fill]]; color: [[fg]]; font-size: 14px; "
             "font-weight: 600; display: flex; align-items: center; gap: 6px; white-space: nowrap"),
    "pill2": ("height: 36px; padding: 0 14px; border-radius: 18px; background: [[fill2]]; color: [[fg]]; font-size: 14px; "
              "font-weight: 600; display: flex; align-items: center; gap: 6px; white-space: nowrap"),
    # a list row straight on the background (Connectors): 44px icon tile, two lines, 68px tall
    "item": ("flex: none; width: 100%; height: 68px; box-sizing: border-box; padding: 0 16px; display: flex; "
             "align-items: center; gap: 12px; color: [[fg]]"),
    "tile": ("flex: none; width: 44px; height: 44px; border-radius: 14px; background: [[fill]]; display: flex; "
             "align-items: center; justify-content: center"),
    "tile2": ("flex: none; width: 44px; height: 44px; border-radius: 14px; background: [[fill2]]; display: flex; "
              "align-items: center; justify-content: center"),      # on a card
    "twoline": "flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px",
    "t16": "font-size: 16px; font-weight: 600; line-height: 22px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis",
    "t14": "font-size: 14px; line-height: 20px; color: [[fg2]]; white-space: nowrap; overflow: hidden; text-overflow: ellipsis",
    "statline": "display: flex; align-items: center; gap: 6px; font-size: 14px; line-height: 20px; color: [[fg2]]",
    "dot": "flex: none; width: 7px; height: 7px; border-radius: 4px",      # add background: a status hue
    # a quiet label chip (a schedule, a kind); [[chip2]] on a card
    "chip": ("flex: none; height: 26px; padding: 0 10px; border-radius: 13px; background: [[fill]]; color: [[fg]]; "
             "font-size: 13px; font-weight: 500; line-height: 20px; display: flex; align-items: center; gap: 5px; white-space: nowrap"),
    "chip2": ("flex: none; height: 26px; padding: 0 10px; border-radius: 13px; background: [[fill2]]; color: [[fg]]; "
              "font-size: 13px; font-weight: 500; line-height: 20px; display: flex; align-items: center; gap: 5px; white-space: nowrap"),
    "note": "font-size: 13px; line-height: 20px; color: [[fg2]]; [[jp]]",
    "mono": "font-family: 'Geist Mono', ui-monospace, 'Roboto Mono', Menlo, monospace",
    # a search field in a header or a drawer
    "search": ("flex: 1; min-width: 0; height: 44px; box-sizing: border-box; padding: 0 14px; border-radius: 22px; "
               "background: [[fill]]; display: flex; align-items: center; gap: 8px; font-size: 15px"),
    # an empty state: centred in the room that is left ([[emptymark]] is the 72px mark above the words)
    "empty": ("flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; "
              "gap: 6px; padding: 0 40px; text-align: center"),
    "emptymark": ("flex: none; width: 72px; height: 72px; margin-bottom: 10px; border-radius: 24px; background: [[fill]]; "
                  "color: [[fg2]]; display: flex; align-items: center; justify-content: center"),
    "emptytitle": "font-size: 18px; font-weight: 600; line-height: 26px; [[jpc]]",
    "emptybody": "font-size: 14px; line-height: 22px; color: [[fg2]]; [[jpc]]",
    # a segmented control: the track; each segment is a 44px-tall button around a 30px pill whose colours come from seg()
    "segtrack": "flex: none; display: flex; padding: 3px; border-radius: 18px; background: [[seg0]]",
    "seghit": "height: 44px; margin: -4px 0; display: flex; align-items: center; justify-content: center",
    "segpill": ("min-width: 44px; height: 30px; box-sizing: border-box; padding: 0 10px; border-radius: 15px; font-size: 13px; "
                "font-weight: 600; display: flex; align-items: center; justify-content: center; white-space: nowrap"),
    # a label / value line inside a sheet
    "grow": "flex: 1; min-width: 0",
    # a row of a menu in a bottom sheet
    "mrow": ("flex: none; height: 52px; box-sizing: border-box; padding: 0 8px; border-radius: 16px; display: flex; align-items: center; "
             "gap: 14px; font-size: 16px; line-height: 22px; color: [[fg]]"),
    # a Bot's turn in a conversation, a quiet line between turns, the day mark
    "turn": "display: flex; flex-direction: column; gap: 6px; font-size: 16px; line-height: 26px",
    "sysline": "display: flex; align-items: center; gap: 6px; font-size: 13px; line-height: 20px; color: [[fg2]]",
    "daymark": "align-self: center; font-size: 12px; line-height: 16px; color: [[fg2]]",
    # a row of the Bot list: 48px face box, two lines, 68px tall
    "brow": ("flex: none; width: 100%; height: 68px; box-sizing: border-box; padding: 0 16px; display: flex; align-items: center; "
             "gap: 12px; color: [[fg]]"),
    "bface": "flex: none; width: 48px; height: 48px; display: flex; align-items: center; justify-content: center",
    "bhead": "display: flex; align-items: baseline; gap: 8px; line-height: 22px",
    "bname": "font-size: 16px; font-weight: 600",
    "btag": "font-size: 12px; color: [[fg2]]",
    "bline": "font-size: 14px; line-height: 20px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis",
    "btime": "font-size: 12px; line-height: 22px; color: [[fg2]]",
    # a choice in a question card or a checklist: 48px, filled when chosen (colours come from paint())
    "choice": ("min-height: 48px; box-sizing: border-box; padding: 8px 14px; border-radius: 16px; display: flex; align-items: center; "
               "gap: 10px; font-size: 15px; font-weight: 500; line-height: 22px; transition: background-color .12s ease"),
    "qcard": "border-radius: 24px; background: [[surface]]; box-shadow: [[elev]]; padding: 16px; display: flex; flex-direction: column; gap: 12px",
    "hit": "flex: none; width: 44px; height: 44px; display: flex; align-items: center; justify-content: center",
    "ell": "min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis",
    # a bubble of the person's own words, and the line that names who speaks in a Bot or group conversation
    "mine": ("align-self: flex-end; max-width: 308px; box-sizing: border-box; padding: 10px 16px; background: [[fill]]; "
             "border-radius: 22px; font-size: 16px; line-height: 26px"),
    "who": "display: flex; align-items: center; gap: 6px; height: 28px",
    "whoface": "flex: none; width: 24px; height: 24px; margin-left: -2px; display: flex; align-items: center; justify-content: center",
    "whoname": "font-size: 13px; font-weight: 600; line-height: 20px",
    "whotime": "font-size: 12px; line-height: 20px; color: [[fg2]]",
    "toolrow": ("align-self: flex-start; max-width: 100%; height: 44px; margin: -4px 0; display: flex; align-items: center; gap: 8px; "
                "font-size: 14px; line-height: 20px; color: [[fg2]]"),
    "send": "width: 36px; height: 36px; border-radius: 18px; display: flex; align-items: center; justify-content: center",
    "kv": "height: 40px; display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 15px; line-height: 22px",
    # the app's own words (notes, empty states, dialogs): lines break between phrases, and the last line is not left
    # with a word's tail; [[jpc]] for centred words, whose lines are also evened out. Conversation text keeps plain wrapping.
    "jp": "word-break: auto-phrase; text-wrap: pretty",
    "jpc": "word-break: auto-phrase; text-wrap: balance",
}

# The script lines behind [[switch key|label]]: sw(on, toggle) makes a switch's holes, flip(k) binds one to state.k.
SWJS = ("const sw = (on, toggle) => ({ on, toggle, bg: on ? '[[inv]]' : 'transparent', ring: on ? '[[inv]]' : '[[fg2]]', "
        "knob: on ? '[[invfg]]' : '[[fg2]]', move: on ? 'translateX(20px)' : 'translateX(0) scale(0.67)' });\n"
        "const flip = (k) => sw(!!s[k], () => this.setState({ [k]: !s[k] }));")

# The script line behind a segmented control: seg(names, current, pick) makes one item per segment
# ({ name, on, bg, shadow, fg, pick }); the markup is a [[segtrack]] of [[seghit]] buttons around [[segpill]] spans.
SEGJS = ("const seg = (names, cur, pick) => names.map((name) => ({ name, on: name === cur, "
         "bg: name === cur ? '[[segon]]' : 'transparent', shadow: name === cur ? '[[elev]]' : 'none', "
         "fg: name === cur ? '[[fg]]' : '[[fg2]]', pick: () => pick(name) }));")

# Marks that are not in Lucide.
PAINTJS = ("const paint = (on) => ({ on, bg: on ? '[[inv]]' : '[[fill2]]', fg: on ? '[[invfg]]' : '[[fg]]', "
           "sub: on ? '[[invfg2]]' : '[[fg2]]' });")
SENDJS = "const send = (on) => ({ bg: on ? '[[inv]]' : '[[fill]]', fg: on ? '[[invfg]]' : '[[fg2]]' });"

# Small replies to a tap that leads nowhere in the mock. acts.c1 / acts.c2: a copy button shows a tick for a moment;
# acts.r1 / acts.r2: the "generate again" mark turns once. [[copybtn c1]] and [[regenbtn r1]] are the buttons.
ACTSJS = ("const tapped = (k, ms) => () => { clearTimeout(this.tapTimer); this.setState({ tapped: k }); "
          "this.tapTimer = setTimeout(() => this.setState({ tapped: null }), ms); };\n"
          "const act = (k) => { const on = s.tapped === k; return { on, off: !on, go: tapped(k, k.charAt(0) === 'r' ? 900 : 1500), "
          "label: on ? 'コピーしました' : 'コピー', spin: on ? 'hm-spin .8s ease' : 'none' }; };\n"
          "const acts = { c1: act('c1'), c2: act('c2'), r1: act('r1'), r2: act('r2') };")
# The model menu of a conversation (mm) and the "add" menu of an input bar (am), as on the home screen.
MODELJS = ("const mm = (() => { const model = s.mmModel || 'Sonnet 5.5', effort = s.mmEffort || '中', open = !!s.mmOpen; "
           "return { model, label: 'モデルを選択: ' + model, open, toggle: () => this.setState({ mmOpen: !open, amOpen: false }), "
           "close: () => this.setState({ mmOpen: false }), "
           "models: ['Sonnet 5.5', 'Opus 5.5', 'Haiku 5.5'].map((name) => ({ name, on: name === model, "
           "pick: () => this.setState({ mmModel: name, mmOpen: false }) })), "
           "efforts: ['オフ', '低', '中', '高'].map((name) => { const on = name === effort; return { name, on, "
           "bg: on ? '[[segon]]' : 'transparent', shadow: on ? '[[elev]]' : 'none', fg: on ? '[[fg]]' : '[[fg2]]', "
           "pick: () => this.setState({ mmEffort: name }) }; }) }; })();")
ATTACHJS = ("const am = { open: !!s.amOpen, turn: s.amOpen ? 'rotate(45deg)' : 'rotate(0deg)', "
            "toggle: () => this.setState({ amOpen: !s.amOpen, mmOpen: false }), close: () => this.setState({ amOpen: false }) };")


def _home_part(first: str, renames: dict) -> str:
    """A popover of the home screen, lifted from its template so that every conversation shows the same one."""
    home = (TPL / "D-Home.tpl.html").read_text(encoding="utf-8")
    start = home.index(first)
    part = home[start:home.index("</sc-if>\n\n", start) + len("</sc-if>")]
    for old, new in renames.items():
        part = part.replace("{{ " + old + " }}", "{{ " + new + " }}")
    return part
CUSTOM_ICONS = {
    "menu-2": '<path d="M4 8.5h16"></path><path d="M4 15.5h10"></path>',
    # The Bot tab: an uneven soft body with two leaning capsule eyes, after the faces Hermes gives its Bots.
    # Drawn here, not taken from one of them. The outline is the resting tab; the filled twin is the open tab.
    "face": ('<path d="M8.6 3.5C10.3 3 13.7 4 15.6 5.2C17.6 6.3 20.2 8.2 20.4 10.5C20.6 12.8 18.7 17.4 16.9 18.9'
             'C15 20.5 11.4 20.5 9.2 19.7C7 18.9 4.3 16.2 3.7 14.2C3 12.3 4.4 9.9 5.2 8.1C6 6.3 6.8 4 8.6 3.5z"></path>'
             '<path d="M9.8 9.4L9.4 12.2"></path><path d="M15.1 9L14.7 11.8"></path>'),
    "face-fill": ('<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M8.2 2.5C10.1 2 13.8 3.1 16 4.4'
                  'C18.2 5.7 21.1 7.8 21.4 10.4C21.6 12.9 19.5 18 17.4 19.7C15.3 21.4 11.3 21.4 8.9 20.6'
                  'C6.4 19.7 3.5 16.6 2.7 14.5C2 12.3 3.6 9.6 4.5 7.7C5.4 5.7 6.3 3.1 8.2 2.5z'
                  'M8.7 9.2A1.1 1.1 0 0 1 10.9 9.5L10.5 12.4A1.1 1.1 0 0 1 8.3 12.1z'
                  'M14 8.8A1.1 1.1 0 0 1 16.2 9.1L15.8 12A1.1 1.1 0 0 1 13.6 11.7z"></path>'),
    # Lucide's own shapes, filled, for the open tab
    "message-circle-fill": ('<path fill="currentColor" d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 '
                            '1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"></path>'),
    "plug-fill": ('<path d="M12 22v-5"></path><path d="M15 8V2"></path><path d="M9 8V2"></path>'
                  '<path fill="currentColor" d="M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z"></path>'),
}

# key, label, icon at rest, icon when open (filled, as both platforms draw the selected tab)
TABS = [("chat", "チャット", "message-circle", "message-circle-fill"), ("bots", "Bot", "face", "face-fill"),
        ("connectors", "コネクタ", "plug", "plug-fill")]


def nav(active: str) -> str:
    links = []
    for key, label, rest, filled in TABS:
        on = key == active
        href = {"chat": "[[to_home]]", "bots": "[[to_bots]]", "connectors": "[[to_connectors]]"}[key]
        current = ' aria-current="page"' if on else ""
        colour, pill, icon, weight = (("[[fg]]", "background: [[navpill]]; ", filled, "2")
                                      if on else ("[[fg2]]", "", rest, "1.9"))
        mark = f"[[icon {icon} 24 {weight}]]"
        if key == "bots" and not on:      # something in the Bot tab is waiting for the person
            label += "、要対応あり"
            mark = (f'<span style="position: relative; display: flex">{mark}<span style="position: absolute; top: -1px; '
                    f'right: -3px; width: 8px; height: 8px; border-radius: 4px; background: [[yellow]]; '
                    f'box-shadow: 0 0 0 2px [[bg]]"></span></span>')
        links.append(
            f'<a href="{href}" class="hm-tap" aria-label="{label}"{current} style="flex: 1; height: 56px; display: flex; '
            f'align-items: center; justify-content: center; color: {colour}">\n'
            f'<span style="width: 64px; height: 40px; border-radius: 20px; {pill}display: flex; align-items: center; '
            f'justify-content: center">{mark}</span></a>'
        )
    return ('<nav aria-label="メイン" style="pointer-events: auto; flex: none; height: 56px; display: flex; padding: 0 28px">\n'
            + "\n".join(links) + "\n</nav>")


ICON = re.compile(r"\[\[icon ([a-z0-9-]+) (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)(?: (\w+))?\]\]")
TOKEN = re.compile(r"\[\[(\w+)\]\]")
FACE = re.compile(r"\[\[face ([a-z0-9-]+) (\d+)\]\]")
FACE_FILE = re.compile(r'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">(.*)</svg>\s*', re.S)
# Faces come from outside: only these elements and attributes are let into a page.
FACE_OK = re.compile(
    r'(?:<g(?: (?:fill="#[0-9a-fA-F]{3,8}"|transform="[a-z0-9 .,()-]*"))*>|</g>'
    r'|<path d="[MLHVCSQTAZmlhvcsqtaz0-9 .,-]*"/>|<circle cx="[0-9.-]+" cy="[0-9.-]+" r="[0-9.]+"/>)*')
FACE_GROUP = re.compile(r'<g fill="(#[0-9a-fA-F]{3,8})">')
SELF_CLOSED = re.compile(r"<(\w+)((?:\s+[\w:-]+=\"[^\"]*\")*)\s*/>")
_icon_cache: dict[str, str] = {}


def icon_body(name: str) -> str:
    if name in CUSTOM_ICONS:
        return CUSTOM_ICONS[name]
    if name not in _icon_cache:
        path = LUCIDE / f"{name}.svg"
        if not path.is_file():
            sys.exit(f"icon not found: {name}")
        svg = path.read_text(encoding="utf-8")
        inner = re.search(r"<svg[^>]*>(.*)</svg>", svg, re.S).group(1)
        inner = SELF_CLOSED.sub(r"<\1\2></\1>", inner)      # the artboard format wants every element closed
        _icon_cache[name] = re.sub(r"\s*\n\s*", "", inner).strip()
    return _icon_cache[name]


def face_fills(name: str, folder: str = "", suffix: str = "") -> list[str]:
    """The fills of a face file, head first, after checking its markup."""
    path = FACES / folder / f"{name}{suffix}.svg"
    if not path.is_file():
        sys.exit(f"face not found: {path}")
    whole = FACE_FILE.fullmatch(path.read_text(encoding="utf-8"))
    if not whole or not FACE_OK.fullmatch(whole.group(1)):
        sys.exit(f"face has markup that is not allowed: {path}")
    return FACE_GROUP.findall(whole.group(1))


BOT_FACES = ["haru", "ren", "yui", "tomo", "tsumugi", "sora", "test"]
ACCENTS = ("red", "yellow", "green", "cyan", "blue", "magenta")


def hue(value: str) -> float:
    r, g, b = (c / 255 for c in rgb(value))
    return colorsys.rgb_to_hls(r, g, b)[0] * 360


def face_colors(tokens: dict, dark: bool) -> dict:
    """Head and eye colours per face: the head moved to the nearest One Half accent and softened
    (what blobatar's `palette` option does), the eyes in the theme's darkest tone. No disc behind a face."""
    colours = {}
    for name in BOT_FACES:
        head, _ = face_fills(name)
        near = min(ACCENTS, key=lambda a: min(abs(hue(tokens[a]) - hue(head)), 360 - abs(hue(tokens[a]) - hue(head))))
        colours[name] = (mix(tokens[near], tokens["bg"], 0.88) if dark else mix(tokens[near], "#FFFFFF", 0.5),
                         tokens["bg"] if dark else tokens["fg"])
    return colours


def face_svg(name: str, size: str, colours: dict) -> str:
    whole = FACE_FILE.fullmatch((FACES / f"{name}.svg").read_text(encoding="utf-8")) if (FACES / f"{name}.svg").is_file() else None
    if not whole or not FACE_OK.fullmatch(whole.group(1)):
        sys.exit(f"face is missing or has markup that is not allowed: {name}")
    inner = whole.group(1)
    if len(FACE_GROUP.findall(inner)) != 2:
        sys.exit(f"face is not a head and a pair of eyes: {name}")
    fills = iter(colours[name.split("-")[0]])         # head, then eyes; ren-thinking wears ren's colours
    inner = FACE_GROUP.sub(lambda g: f'<g fill="{next(fills)}">', inner)
    inner = SELF_CLOSED.sub(r"<\1\2></\1>", inner)
    return (f'<svg width="{size}" height="{size}" viewBox="0 0 100 100" aria-hidden="true" '
            f'style="flex: none; display: block">{inner}</svg>')


# ---- Brand marks of connected services ----
# Hermes Desktop keeps no logo files: its connector chip draws a Simple Icons glyph (lib/mcp-brands.tsx), and
# Tabler's outline mark for Slack, which Simple Icons no longer carries. Same sources here. The collection is
# CC0 and Tabler is MIT; every mark stays its owner's trademark.
# key: (file, colour or "" to take the collection's own, the mark is black or white by design)
BRANDS = {
    "gmail": ("gmail", "#EA4335", False),
    "gcal": ("googlecalendar", "#4285F4", False),
    "gdrive": ("googledrive", "#4285F4", False),
    "gsheets": ("googlesheets", "#34A853", False),
    "notion": ("notion", "#000000", True),
    "slack": ("tabler:brand-slack", "#4A154B", False),
    "github": ("github", "#181717", True),
    "todoist": ("todoist", "#E44332", False),
    "linear": ("linear", "#5E6AD2", False),
    "sentry": ("sentry", "#362D59", False),
    "figma": ("figma", "#F24E1E", False),
    "supabase": ("supabase", "#3FCF8E", False),
    "cloudflare": ("cloudflare", "", False),
    "onepassword": ("1password", "", False),
    "bitwarden": ("bitwarden", "", False),
    # AI providers (the settings list); OpenAI and Nous have no mark in the collection and keep a letter
    "anthropic": ("anthropic", "", True),
    "gemini": ("googlegemini", "", False),
    "openrouter": ("openrouter", "", False),
    "ollama": ("ollama", "", True),
}
BRAND_STYLE = "color"       # color: the mark in its own colour on the plain tile; hermes: on a tint of its colour; mono
BRAND_STYLES = ("color", "hermes", "mono")
BRAND_PATH = re.compile(r'<path d="([MLHVCSQTAZmlhvcsqtaz0-9eE .,+-]+)"\s*/>')
_brand_cache: dict[str, tuple[str, str]] = {}
_simple_hex: dict[str, str] = {}


def brand_mark(key: str) -> tuple[str, str]:
    """(svg attributes, svg body) of a mark. The files come from outside: only path data is let into a page."""
    if key not in _brand_cache:
        file = BRANDS[key][0]
        if file.startswith("tabler:"):
            svg = (TABLER / f"{file[7:]}.svg").read_text(encoding="utf-8")
            paths = [d for d in BRAND_PATH.findall(svg)]
            attrs = 'fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"'
        else:
            svg = (SIMPLE / "icons" / f"{file}.svg").read_text(encoding="utf-8")
            paths = BRAND_PATH.findall(svg)
            attrs = 'fill="currentColor"'
            if len(paths) != 1 or svg.count("<path") != 1:
                sys.exit(f"brand mark {key}: unexpected file")
        if not paths:
            sys.exit(f"brand mark {key}: no path")
        _brand_cache[key] = (attrs, "".join(f'<path d="{d}"></path>' for d in paths))
    return _brand_cache[key]


def brand_hex(key: str) -> str:
    file, colour, _ = BRANDS[key]
    if colour:
        return colour
    if not _simple_hex:
        data = json.loads((SIMPLE / "data" / "simple-icons.json").read_text(encoding="utf-8"))
        for item in data:
            if re.fullmatch(r"[0-9A-Fa-f]{6}", item.get("hex", "")):
                _simple_hex[item["slug"]] = "#" + item["hex"].upper()
    return _simple_hex[file]


def legible(colour: str, bg: str, least: float = 3.0) -> str:
    """A mark's colour, moved towards the far end of the theme only as far as it takes to stand out from its tile."""
    far = "#FFFFFF" if luminance(bg) < 0.2 else "#000000"
    out, step = colour, 0
    while contrast(out, bg) < least and step < 25:
        step += 1
        out = mix(far, colour, step * 0.04)
    return out


def brand_colours(key: str, tokens: dict, style: str, on_card: bool) -> tuple[str, str]:
    """(mark, tile) colours of a brand tile on the page or on a card."""
    colour, mono = brand_hex(key), BRANDS[key][2]
    plain = tokens["fill2"] if on_card else tokens["fill"]
    if style == "mono":
        return tokens["fg"], plain
    tile = mix(colour, tokens["surface"] if on_card else tokens["bg"], 0.16) if style == "hermes" else plain
    if mono or contrast(colour, tile) < 1.5:     # a mark as dark as the dark theme follows the text, as a black one does
        return tokens["fg"], tile
    return legible(colour, tile), tile


def brand_js(tokens: dict) -> str:
    """The same colours for a board's script: brandOf(style, key, onCard) gives { fg, bg, known }."""
    rows = []
    for style in BRAND_STYLES:
        cells = ", ".join(
            f"{key}: '" + "|".join(brand_colours(key, tokens, style, False) + brand_colours(key, tokens, style, True)) + "'"
            for key in BRANDS)
        rows.append(f"{style}: {{ {cells} }}")
    return ("const brandSet = { " + ", ".join(rows) + " };\n"
            "const brandOf = (style, key, onCard) => { const hit = (brandSet[style] || brandSet.color)[key]; "
            f"const p = (hit || '{tokens['fg']}|{tokens['fill']}|{tokens['fg']}|{tokens['fill2']}').split('|'); "
            "return { fg: onCard ? p[2] : p[0], bg: onCard ? p[3] : p[1], known: !!hit, plain: !hit }; };")


BRAND = re.compile(r"\[\[brand (\w+) (\d+)\]\]")
BRAND_COLOUR = re.compile(r"\[\[b(fg|bg)(2?) (\w+)\]\]")


SWITCH = re.compile(r"\[\[switch ([\w.]+)\|([^\]|]+)\]\]")


def switch(m: re.Match) -> str:
    key, label = m.groups()
    hole = lambda part: "{{ " + key + "." + part + " }}"
    return (f'<button type="button" role="switch" aria-checked="{hole("on")}" aria-label="{label}" '
            f'onClick="{hole("toggle")}" style="flex: none; width: 52px; height: 44px; display: flex; align-items: center">'
            f'<span style="width: 52px; height: 32px; box-sizing: border-box; padding: 4px; border-radius: 16px; '
            f'background: {hole("bg")}; box-shadow: inset 0 0 0 2px {hole("ring")}; display: flex; align-items: center; '
            f'transition: background-color .16s ease, box-shadow .16s ease">'
            f'<span style="width: 24px; height: 24px; border-radius: 12px; background: {hole("knob")}; '
            f'transform: {hole("move")}; transition: transform .16s ease, background-color .16s ease"></span></span></button>')


# --- parts written as [[name args]] in a template; they are filled in before the styles and the icons ---
HEAD = """<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>D One Half [[theme]] · [[what]]</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
[[css]]
</style>
</helmet>
<div style="[[root]]">
"""


def _logic(m: re.Match) -> str:
    """[[logic]] or [[logic key|option,option|default]] (default @name reads a value of the screen's own)."""
    props = {}
    if m.group(1):
        default = m.group(3)
        props[m.group(1)] = {"editor": "enum", "options": m.group(2).split(","),
                             "default": f"[[{default[1:]}]]" if default.startswith("@") else default}
    props["$preview"] = {"width": 393, "height": 786}
    return ("</div>\n</x-dc>\n<script type=\"text/x-dc\" data-dc-script data-props='"
            + json.dumps(props, ensure_ascii=False, separators=(",", ":")) + "'>\nclass Component extends DCLogic {")


def _confirm(m: re.Match) -> str:
    top, title, body, cancel, icon, label, target = m.groups()
    mark = f"[[icon {icon} 17 2.2 red]]"
    action = (f'<a href="[[{target[1:]}]]" class="hm-tap" style="[[danger]]">{mark}{label}</a>' if target.startswith("@")
              else f'<button type="button" class="hm-tap" onClick="{{{{ {target} }}}}" style="[[danger]]">{mark}{label}</button>')
    return (f'<button type="button" aria-label="閉じる" onClick="{{{{ {cancel} }}}}" style="[[shade]]"></button>\n'
            f'<div role="alertdialog" aria-labelledby="cf-{cancel}-t" aria-describedby="cf-{cancel}-b" style="[[dialog]]; top: {top}px">\n'
            f'<h2 id="cf-{cancel}-t" style="[[dialogtitle]]">{title}</h2>\n'
            f'<p id="cf-{cancel}-b" style="[[dialogbody]]">{body}</p>\n'
            f'<div style="margin-top: 10px; display: flex; gap: 8px">\n'
            f'<button type="button" class="hm-tap" onClick="{{{{ {cancel} }}}}" style="[[secondary]]">キャンセル</button>\n'
            f'{action}\n</div>\n</div>')


def _navrow(m: re.Match) -> str:
    target, icon, label, value = m.groups()
    mark = "" if icon == "none" else f"[[icon {icon} 20 2 fg2]]"
    val = f'<span style="[[val]]">{value}</span>' if value else ""
    return (f'<a href="[[{target}]]" class="hm-row" style="[[row]]">{mark}<span style="[[grow]]">{label}</span>{val}[[chev]]</a>')


T = r"([^\]|]+)"          # a piece of text between bars
MACROS = [
    (re.compile(r"\[\[head\]\]\n?"), lambda m: HEAD),
    (re.compile(r"\[\[logic(?: (\w+)\|" + T + r"\|" + T + r")?\]\]"), _logic),
    (re.compile(r"\[\[end\]\]"), lambda m: "}\n</script>\n</body>\n</html>"),
    (re.compile(r"\[\[back (\w+)\|" + T + r"\]\]"),
     lambda m: f'<a href="[[{m[1]}]]" class="hm-tap" aria-label="{m[2]}" style="[[circle]]">[[icon arrow-left 22 2]]</a>'),
    (re.compile(r"\[\[close (\w+)\|" + T + r"\]\]"),
     lambda m: f'<a href="[[{m[1]}]]" class="hm-tap" aria-label="{m[2]}" style="[[circle]]">[[icon x 22 2]]</a>'),
    (re.compile(r"\[\[shadebtn ([\w.]+)\]\]"),
     lambda m: f'<button type="button" aria-label="閉じる" onClick="{{{{ {m[1]} }}}}" style="[[shade]]"></button>'),
    (re.compile(r"\[\[sheethead ([\w-]+)\|" + T + r"\|([\w.]+)\]\]"),
     lambda m: (f'<span aria-hidden="true" style="[[grab]]"></span>\n'
                f'<div style="flex: none; margin-top: 10px; display: flex; align-items: center; gap: 8px">\n'
                f'<h2 id="{m[1]}" style="[[sheettitle]]">{m[2]}</h2>\n'
                f'<button type="button" class="hm-tap" aria-label="閉じる" onClick="{{{{ {m[3]} }}}}" style="[[xhit]]">'
                f'<span style="[[xdisc]]">[[icon x 17 2.4]]</span></button>\n</div>')),
    (re.compile(r"\[\[navrow (\w+)\|([a-z0-9-]+)\|" + T + r"\|([^\]|]*)\]\]"), _navrow),
    (re.compile(r"\[\[confirm (\d+)\|" + T + r"\|" + T + r"\|([\w.]+)\|([a-z0-9-]+)\|" + T + r"\|(@?[\w.]+)\]\]"), _confirm),
    (re.compile(r"\[\[segs ([\w.]+)\|" + T + r"\]\]"),
     lambda m: (f'<div role="group" aria-label="{m[2]}" style="[[segtrack]]">\n'
                f'<sc-for list="{{{{ {m[1]} }}}}" as="g" hint-placeholder-count="3">\n'
                f'<button type="button" class="hm-tap" aria-pressed="{{{{ g.on }}}}" onClick="{{{{ g.pick }}}}" style="[[seghit]]; flex: 1">'
                f'<span style="[[segpill]]; flex: 1; background: {{{{ g.bg }}}}; box-shadow: {{{{ g.shadow }}}}; color: {{{{ g.fg }}}}">'
                f'{{{{ g.name }}}}</span></button>\n</sc-for>\n</div>')),
    (re.compile(r"\[\[faceof ([\w.]+) (\d+)\]\]"),
     lambda m: "".join(f'<sc-if value="{{{{ {m[1]}.is.{name} }}}}" hint-placeholder-val="{{{{ false }}}}">[[face {name} {m[2]}]]</sc-if>'
                       for name in BOT_FACES)),
    (re.compile(r"\[\[brandof ([\w.]+) (\d+)\]\]"),
     lambda m: "".join(f'<sc-if value="{{{{ {m[1]}.i.{key} }}}}" hint-placeholder-val="{{{{ false }}}}">[[brand {key} {m[2]}]]</sc-if>'
                       for key in BRANDS)),
    (re.compile(r"\[\[copybtn (\w+)\]\]"),
     lambda m: (f'<button type="button" class="hm-tap" aria-label="{{{{ acts.{m[1]}.label }}}}" onClick="{{{{ acts.{m[1]}.go }}}}" style="[[hit]]">'
                f'<sc-if value="{{{{ acts.{m[1]}.off }}}}" hint-placeholder-val="{{{{ true }}}}">[[icon copy 18 2]]</sc-if>'
                f'<sc-if value="{{{{ acts.{m[1]}.on }}}}" hint-placeholder-val="{{{{ false }}}}">[[icon check 18 2.6 green]]</sc-if></button>')),
    (re.compile(r"\[\[regenbtn (\w+)\]\]"),
     lambda m: (f'<button type="button" class="hm-tap" aria-label="もう一度生成" onClick="{{{{ acts.{m[1]}.go }}}}" style="[[hit]]">'
                f'<span style="display: flex; animation: {{{{ acts.{m[1]}.spin }}}}">[[icon rotate-cw 18 2]]</span></button>')),
    (re.compile(r"\[\[modelpill\]\]"),
     lambda m: ('<button type="button" class="hm-tap" aria-label="{{ mm.label }}" aria-expanded="{{ mm.open }}" onClick="{{ mm.toggle }}" '
                'style="[[hpill]]; padding: 0 12px 0 18px; gap: 4px; font-size: 15px; font-weight: 600">{{ mm.model }}[[icon chevron-down 16 2.4 fg2]]</button>')),
    (re.compile(r"\[\[modelpop\]\]"),
     lambda m: _home_part('<sc-if value="{{ modelOpen }}"', {"modelOpen": "mm.open", "closeAll": "mm.close", "models": "mm.models", "efforts": "mm.efforts"})
     .replace('id="think-label"', 'id="mm-think"').replace('aria-labelledby="think-label"', 'aria-labelledby="mm-think"')),
    (re.compile(r"\[\[attachpop (\d+)\]\]"),
     lambda m: _home_part('<sc-if value="{{ attachOpen }}"', {"attachOpen": "am.open", "closeAll": "am.close"}).replace("bottom: 136px", f"bottom: {m[1]}px")),
    (re.compile(r"\[\[plusmark\]\]"),
     lambda m: '<span style="display: flex; transition: transform .16s ease; transform: {{ am.turn }}">[[icon plus 23 2]]</span>'),
    (re.compile(r"\[\[gap (\d+)\]\]"), lambda m: f'<div aria-hidden="true" style="flex: none; height: {m[1]}px"></div>'),
    (re.compile(r"\[\[chev\]\]"), lambda m: "[[icon chevron-right 16 2.2 fg2]]"),
    (re.compile(r"\[\[hr\]\]"), lambda m: '<span aria-hidden="true" style="[[sep]]"></span>'),
    (re.compile(r"\[\[hr0\]\]"), lambda m: '<span aria-hidden="true" style="[[sep0]]"></span>'),
    (re.compile(r"\[\[spin (\d+)\]\]"),
     lambda m: (f'<span aria-hidden="true" style="flex: none; width: {m[1]}px; height: {m[1]}px; box-sizing: border-box; border-radius: 50%; '
                f'border: 2px solid [[blue_t]]; border-top-color: [[blue]]; animation: hm-spin .8s linear infinite"></span>')),
]


def expand(template: str, tab: str, values: dict, colours: dict) -> str:
    for pattern, make in MACROS:
        template = pattern.sub(make, template)
    html = template.replace("[[css]]", CSS).replace("[[nav]]", nav(tab)).replace("[[swjs]]", SWJS).replace("[[segjs]]", SEGJS).replace("[[paintjs]]", PAINTJS).replace("[[sendjs]]", SENDJS).replace("[[actsjs]]", ACTSJS).replace("[[modeljs]]", MODELJS).replace("[[attachjs]]", ATTACHJS)
    for name, style in STYLES.items():
        html = html.replace(f"[[{name}]]", style)
    html = SWITCH.sub(switch, html)

    def icon(m: re.Match) -> str:
        name, size, weight, colour = m.groups()
        stroke = values[colour] if colour else "currentColor"
        return (f'<svg width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="{stroke}" '
                f'stroke-width="{weight}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" '
                f'style="flex: none">{icon_body(name)}</svg>')

    html = html.replace("[[brandjs]]", brand_js(values)).replace("[[brandstyle]]", BRAND_STYLE)

    def brand(m: re.Match) -> str:
        if m.group(1) not in BRANDS:
            sys.exit(f"{values['what']}: no brand mark {m.group(1)}")
        attrs, body = brand_mark(m.group(1))
        return (f'<svg width="{m.group(2)}" height="{m.group(2)}" viewBox="0 0 24 24" {attrs} aria-hidden="true" '
                f'style="flex: none">{body}</svg>')

    html = BRAND.sub(brand, html)
    html = BRAND_COLOUR.sub(
        lambda m: brand_colours(m.group(3), values, BRAND_STYLE, m.group(2) == "2")[0 if m.group(1) == "fg" else 1], html)
    html = ICON.sub(icon, html)
    html = FACE.sub(lambda m: face_svg(m.group(1), m.group(2), colours), html)
    missing = sorted(set(TOKEN.findall(html)) - set(values))
    if missing:
        sys.exit(f"{values['what']}: unknown tokens {missing}")
    return TOKEN.sub(lambda m: values[m.group(1)], html)


# file stem, template, open tab, name on the canvas, values of its own
SCREENS = [
    ("SignIn", "D-SignIn", "", "サインイン", {}),
    ("Home", "D-Home", "chat", "Chat ホーム", {}),
    ("Chat", "D-Chat", "chat", "Chat 会話 · 承認", {"phase0": "承認待ち"}),
    ("ChatAsk", "D-Chat", "chat", "Chat 会話 · 質問", {"phase0": "質問"}),
    ("History", "D-History", "chat", "履歴ドロワー", {}),
    ("Settings", "D-Settings", "", "設定", {}),
    ("Bots", "D-Bots", "bots", "Bot 一覧", {}),
    ("BotChat", "D-BotChat", "", "Bot Chat", {}),
    ("BotDetail", "D-BotDetail", "", "Bot 詳細", {}),
    ("BotNew", "D-BotEdit", "", "Bot 作成", {"mode": "new", "done": "to_bots"}),
    ("BotEdit", "D-BotEdit", "", "Bot 編集", {"mode": "edit", "done": "to_botdetail"}),
    ("Routines", "D-Routines", "", "ルーティン一覧", {}),
    ("RoutineNew", "D-RoutineNew", "", "ルーティン作成", {}),
    ("Connectors", "D-Connectors", "connectors", "コネクタ一覧", {}),
]

# More screens, one file per package: tpl/screens.d/<package>.json holds [stem, template, tab, name, own values] rows.
for _extra in sorted((TPL / "screens.d").glob("*.json")):
    for _row in json.loads(_extra.read_text(encoding="utf-8")):
        if _row[0] in {stem for stem, *_ in SCREENS}:
            sys.exit(f"{_extra.name}: the stem {_row[0]} is already taken")
        SCREENS.append(tuple(_row))


def build(only: set[str] | None = None) -> None:
    for name, tokens in THEMES.items():
        for fg, bg in TEXT_PAIRS:
            ratio = contrast(tokens[fg], tokens[bg])
            if ratio < 4.5:
                sys.exit(f"{name}: {fg} on {bg} is {ratio:.2f}:1")
    for stem, tpl, tab, what, own in SCREENS:
        if only and stem not in only:
            continue
        path = TPL / f"{tpl}.tpl.html"
        if not path.is_file():
            print(f"-- no template yet: {tpl}")
            continue
        template = path.read_text(encoding="utf-8")
        for name, tokens in THEMES.items():
            values = dict(tokens)
            values.update(own)
            values["what"] = what
            for other, *_ in SCREENS:
                values[f"to_{other.lower()}"] = f"D-{other}-{name}.dc.html"
            if "done" in own:                   # where this board's primary action leads
                values["donehref"] = values[own["done"]]
            for key, target in own.items():     # "back_to": "to_settings" gives [[backhref]]
                if key.endswith("_to"):
                    values[key[:-3] + "href"] = values[target]
            html = expand(template, tab, values, face_colors(tokens, name == "Dark"))
            if "[[" in html or "]]" in html.replace("]]>", ""):
                sys.exit(f"{stem}: something was left unexpanded")
            out = OUT / f"D-{stem}-{name}.dc.html"
            out.write_text(html, encoding="utf-8")
            print(out.name, len(html))


if __name__ == "__main__":
    build(set(sys.argv[1:]) or None)
