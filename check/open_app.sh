# usage: open_app.sh DIR : install the signed app in DIR and open it
set -euo pipefail
case "$RUNNER_OS" in
macOS)
  hdiutil attach "$1/Unsloth-Desktop-MacOS.dmg" -mountpoint /tmp/dmg -nobrowse -quiet
  rm -rf /Applications/Unsloth.app; cp -R /tmp/dmg/*.app /Applications/; hdiutil detach /tmp/dmg -quiet
  APP=/Applications/Unsloth.app
  spctl --assess --type execute -vv "$APP"; xcrun stapler validate "$APP"; du -sh "$APP"
  find "$APP/Contents/Resources/mimir" -type f -exec xattr -w com.apple.quarantine "0081;00000000;Safari;" {} +
  open "$APP" ;;
Linux)
  sudo apt-get update -q > /dev/null; sudo apt-get install -y -q "./$1"/*.deb xvfb dbus-x11 bubblewrap > /dev/null
  bin=$(dpkg -L "$(dpkg-deb -f "$1"/*.deb Package)" | grep /bin/ | head -1)
  dpkg-deb -f "$1"/*.deb Version
  nohup xvfb-run -a dbus-run-session "$bin" > app.log 2>&1 & ;;
Windows)
  pwsh -NoProfile -Command '
    Start-Process (Resolve-Path "'"$1"'/Unsloth-Desktop-Windows.exe").Path -ArgumentList "/S" -Wait
    $key = Get-ItemProperty HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*, HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\* -ErrorAction SilentlyContinue | Where-Object DisplayName -like "Unsloth*"
    $dir = $key.InstallLocation.Trim([char]34)
    Write-Host $key.DisplayVersion (Get-AuthenticodeSignature (Join-Path $dir "mimir\mimir.exe")).Status
    if (-not (Get-Process unsloth-studio -ErrorAction SilentlyContinue)) { Start-Process (Join-Path $dir "unsloth-studio.exe") }' ;;
esac
