#!/bin/sh
# Keeps an unpacked install of NativeRead up to date.
#
#   scripts/auto-update.sh run        update this folder once
#   scripts/auto-update.sh install    do that every hour, also after a restart (macOS)
#   scripts/auto-update.sh uninstall  stop doing it
#   scripts/auto-update.sh status     show whether it is on, and the latest results
#
# Only moves a clean `main` forward to a newer version (see manifest.json) whose "verify" check passed
# on GitHub. A folder with local changes, or on another branch, is left alone.

LABEL=com.nativeread.autoupdate
REPO=Chih-Kai-Wang/native-read
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/NativeRead-update.log"

say() { echo "$(date '+%Y-%m-%d %H:%M') $*"; }

# Prints why this folder cannot be updated, or nothing.
blocker() {
  if [ "$(git rev-parse --show-toplevel 2>/dev/null)" != "$ROOT" ]; then echo "this folder is not a git clone"; return; fi
  if [ "$(git symbolic-ref --quiet --short HEAD)" != main ]; then echo "this folder is not on main"; return; fi
  case "$(git config --get remote.origin.url)" in
    "https://github.com/$REPO"|"https://github.com/$REPO.git"|"git@github.com:$REPO.git") ;;
    *) echo "origin is not $REPO" ;;
  esac
}

version_of() { git show "$1:manifest.json" | sed -n 's/^ *"version": *"\([0-9.]*\)".*/\1/p' | head -1; }

# Is $1 a higher version than $2?
is_newer() {
  [ -n "$1" ] && [ "$1" != "$2" ] &&
    [ "$(printf '%s\n%s\n' "$1" "$2" | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)" = "$1" ]
}

run() {
  reason=$(blocker)
  if [ -n "$reason" ]; then say "skipped: $reason"; return 0; fi
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then say "skipped: this folder has local changes"; return 0; fi
  if ! GIT_TERMINAL_PROMPT=0 git fetch --quiet origin main; then say "failed: could not reach GitHub"; return 1; fi

  target=$(git rev-parse --verify --quiet refs/remotes/origin/main) || return 1
  # Chrome only switches over for a new version; taking anything else would mix old and new code.
  is_newer "$(version_of "$target")" "$(version_of HEAD)" || return 0
  if ! git merge-base --is-ancestor HEAD "$target"; then say "skipped: this folder has commits GitHub does not"; return 0; fi

  checks=$(curl -fsS --max-time 20 "https://api.github.com/repos/$REPO/commits/$target/check-runs?check_name=verify&filter=latest") || {
    say "failed: could not read the check result"; return 1
  }
  if ! printf '%s' "$checks" | grep -q '"conclusion": *"success"' ||
     printf '%s' "$checks" | grep -Eq '"conclusion": *(null|"(failure|cancelled|timed_out|action_required|startup_failure|stale)")'; then
    say "waiting: $(git rev-parse --short "$target") has not passed its checks"; return 0
  fi

  if git -c core.hooksPath=/dev/null merge --quiet --ff-only "$target"; then
    say "updated to $(version_of HEAD) ($(git rev-parse --short HEAD))"
  else
    say "failed: could not update the files"; return 1
  fi
}

install() {
  if [ "$(uname)" != Darwin ]; then
    echo "Automatic runs are set up on macOS only. Elsewhere, run this every hour with your scheduler:"
    echo "  sh \"$ROOT/scripts/auto-update.sh\" run"
    return 1
  fi
  reason=$(blocker)
  if [ -n "$reason" ]; then echo "Not set up: $reason"; return 1; fi
  case "$ROOT/" in
    "$HOME/Desktop/"*|"$HOME/Documents/"*|"$HOME/Downloads/"*|"$HOME/Library/Mobile Documents/"*)
      echo "Not set up: macOS keeps background jobs out of this folder. Move it, for example to $HOME/native-read"
      return 1 ;;
  esac
  mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
  escaped=$(printf '%s' "$ROOT" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g')
  cat > "$PLIST" <<PLIST_END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/sh</string><string>$escaped/scripts/auto-update.sh</string><string>run</string></array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>3600</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$(printf '%s' "$LOG" | sed 's/&/\&amp;/g')</string>
  <key>StandardErrorPath</key><string>$(printf '%s' "$LOG" | sed 's/&/\&amp;/g')</string>
</dict>
</plist>
PLIST_END
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
  launchctl bootstrap "gui/$(id -u)" "$PLIST" && echo "Automatic updates are on for $ROOT"
}

uninstall() {
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
  rm -f "$PLIST"
  echo "Automatic updates are off"
}

status() {
  if launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then echo "on"; else echo "off"; fi
  [ -f "$LOG" ] && tail -5 "$LOG"
  return 0
}

# In a function, and ending with exit: an update may replace this very file while it runs.
main() {
  ROOT=$(cd "$(dirname "$0")/.." && pwd -P) && cd "$ROOT" || exit 1
  case "$1" in
    run|install|uninstall|status) "$1" ;;
    *) sed -n '2,10s/^# \{0,1\}//p' "$0"; exit 2 ;;
  esac
}
main "$@"; exit $?
