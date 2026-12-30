# Closes the app and its Studio, as quitting it does.
case "$RUNNER_OS" in
macOS) osascript -e 'quit app "Unsloth"' || pkill -f Unsloth.app ;;
Linux) pkill -f /unsloth-studio || true ;;
Windows) pwsh -NoProfile -Command 'Get-Process unsloth-studio -ErrorAction SilentlyContinue | Stop-Process -Force' ;;
esac
sleep 5
~/.unsloth/studio/unsloth_studio/bin/unsloth studio stop 2>/dev/null || ~/.unsloth/studio/unsloth_studio/Scripts/unsloth.exe studio stop 2>/dev/null || true
sleep 2
