# Unregister SoundTube Companion Host from Firefox
$regPath = "HKCU:\Software\Mozilla\NativeMessagingHosts\sound_tube_companion"
if (Test-Path $regPath) {
    Remove-Item -Path $regPath -Recurse -Force
    Write-Host "Unregistered sound_tube_companion from Firefox registry." -ForegroundColor Green
} else {
    Write-Host "Registry entry not found." -ForegroundColor Yellow
}
