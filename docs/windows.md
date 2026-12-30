# Parachute on Windows x64

Use **Setup.exe** to install Parachute for your Windows account. If you prefer to run it from a folder, use the **ZIP** instead. Neither requires Node.js or Rust. These Actions packages are unsigned.

## Download and check the files

1. Sign in to GitHub and download `parachute-windows-x64` from the [download table](../README.md#download).
2. In File Explorer, choose **Extract All** on the downloaded ZIP. Use a new, empty folder. It should contain the x64 Setup executable, a second ZIP containing the app, and `SHA256SUMS-windows`.
3. Open PowerShell in that folder and run `Get-FileHash -Algorithm SHA256 -Path .\Parachute-*`. Match the **Hash** for each filename with its line in `SHA256SUMS-windows`; uppercase and lowercase letters are equivalent. If a file is missing or either hash differs, don’t run it. Download the bundle again from the same run.

Matching hashes check that you have the files the workflow produced. They are not a publisher signature. Windows may warn about an unknown publisher or block an unsigned app. If Smart App Control or your organization blocks it, leave the protection on. The hosted installation check does not establish compatibility with Windows 11 Smart App Control.

## Open Parachute

- **Setup:** Open the file ending in `-win-x64-Setup.exe` as your regular user. You can remove this installation from Windows **Settings → Apps → Installed apps**.
- **ZIP:** Use **Extract All** on the *inner* `-win-x64.zip`, then open `Parachute.exe` in the extracted folder. Keep the executable beside its `resources` folder and the other files. Don’t run it inside the ZIP.

Choose **Set up Parachute**. To try typing first, skip the microphone and choose **Decide later** on the AI screen. Use the shortcut setup shows or choose **Ask Parachute** in the tray. Type `label Hello` for a local check that doesn’t need a key. [Connect CollectivIQ or your own model](../README.md#choose-your-ai) when you want to ask about the screen.

<p><img src="screenshots/current/windows-setup.png" width="540" alt="Windows shortcut setup shows the Ctrl and Space keys and asks you to press them together; Skip is also available." /><br /><em>Windows setup, rendered offline with a sample shortcut. This is an app screen, not the Windows installer.</em></p>

## If the screen or microphone is unavailable

Use **Settings → Access → Check my computer** in Parachute to see which check failed. If voice is off, check access for desktop apps in Windows **Microphone** privacy settings or keep typing. If capture fails, check Windows screen capture permissions and your organization’s policy. Standard apps cannot control windows running as administrator. Keep Parachute in your normal account.

Before a cloud request, close private windows and check [who receives your screen and voice](../SECURITY.md#what-leaves-your-computer). **Stop** in the bar or tray ends the session. For an installation problem, [report a Windows bug](https://github.com/stefanoromang/parachute/issues/new?template=bug-windows.yml) with the build run, package and error message. Leave out keys and personal screenshots.
