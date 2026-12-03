# This body is appended to a fixture-specific shebang, tool and scenario.
# Only the isolated CLI staging home may receive registration changes.
set -eu
case "$SCENARIO" in
  slow) exec /bin/sleep 3 ;;
  oversized) /bin/dd if=/dev/zero bs=65537 count=1 2>/dev/null; exit 0 ;;
  malformed) echo 'unexpected fixture'; exit 0 ;;
  exists) echo 'entry already exists' >&2; exit 1 ;;
  not_found) echo 'name not found' >&2; exit 1 ;;
esac
if [ "$1" = '--version' ]; then
  printf '%s 1.2.3 (fixture)\n' "$TOOL"
  exit 0
fi
case "$TOOL" in
  claude)
    [ "$*" = '-p /usage --output-format stream-json --verbose --no-session-persistence' ]
    /bin/cat "$HOME/claude-usage.jsonl"
    ;;
  codex)
    [ "$*" = 'app-server' ]
    read -r init
    case "$init" in *'"method":"initialize"'*) ;; *) exit 2 ;; esac
    echo '{"id":1,"result":{"userAgent":"ignored"}}'
    read -r ready
    read -r request
    case "$ready" in *'"method":"initialized"'*) ;; *) exit 2 ;; esac
    case "$request" in *'"id":2'*'"method":"account/rateLimits/read"'*) ;; *) exit 2 ;; esac
    /bin/cat "$HOME/codex-limits.jsonl"
    # The real server can keep the session alive after its reply.
    exec /bin/sleep 3
    ;;
  grok|gemini)
    case "$HOME" in */aphrodite-registration-*) ;; *) exit 93 ;; esac
    [ "$1" = 'mcp' ]
    if [ "$TOOL" = 'grok' ]; then
      file="$HOME/.grok/config.toml"
      if [ "$2" = 'add' ]; then
        [ "$#" = 5 ] && [ "$3" = 'aphrodite' ] && [ "$4" = '--' ] || exit 82
        printf '[mcp_servers.aphrodite]\ncommand = "%s"\n' "$5" > "$file"
      else
        [ "$*" = 'mcp remove aphrodite' ] || exit 83
        /bin/rm "$file"
      fi
    else
      file="$HOME/.gemini/settings.json"
      [ "$3" = '-s' ] && [ "$4" = 'user' ] && [ "$5" = 'aphrodite' ] || exit 84
      if [ "$2" = 'add' ]; then
        [ "$#" = 6 ]
        printf '{"mcpServers":{"aphrodite":{"command":"%s"}}}\n' "$6" > "$file"
      else
        [ "$#" = 5 ] && [ "$2" = 'remove' ]
        echo '{}' > "$file"
      fi
    fi
    ;;
  *) exit 2 ;;
esac
if [ "$SCENARIO" = 'after_write_slow' ]; then exec /bin/sleep 3; fi
