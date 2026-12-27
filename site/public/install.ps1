# Installs Unimatrix Zero on Windows:
#   irm https://unimatrixzero.dev/install.ps1 | iex
# ASCII only: Windows PowerShell 5.1 garbles anything else it reads from the web.

function Install-UnimatrixZero {
  $ErrorActionPreference = 'Stop'
  # Its progress bar makes Windows PowerShell download many times slower.
  $ProgressPreference = 'SilentlyContinue'

  $site = 'https://unimatrixzero.dev'
  $releases = 'https://github.com/qodesmith/unimatrix-zero/releases/download'
  $name = 'unimatrix-zero-win-x64.exe'
  $notReady = 'Unimatrix Zero isn''t ready to download yet. Try again later.'

  # An App Control policy sets this, and it refuses the .NET calls below.
  if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') {
    Write-Warning "This PC doesn't let this script run. Download Unimatrix Zero from $site instead. If Windows won't open it, see $site/#windows-wont-open-it"
    return
  }

  try {
    $manifest = Invoke-RestMethod -UseBasicParsing "$site/manifest.json"
  } catch {
    $response = $_.Exception.Response

    if ($response -and [int]$response.StatusCode -eq 404) {
      Write-Warning $notReady
    } elseif ($response) {
      Write-Warning 'unimatrixzero.dev isn''t working right now. Try again later.'
    } else {
      Write-Warning 'Couldn''t reach unimatrixzero.dev. Check your internet connection, then try again.'
    }

    return
  }

  $tag = $manifest.shell.tag
  $expected = $manifest.shell.files.$name

  if ($tag -notmatch '^shell-\d+$' -or -not $expected) {
    Write-Warning $notReady
    return
  }

  $folder = Join-Path $env:TEMP "unimatrix-zero-$([Guid]::NewGuid())"
  $file = Join-Path $folder $name

  try {
    $null = New-Item -ItemType Directory $folder
    Write-Host 'Downloading Unimatrix Zero. This can take a few minutes.'

    try {
      Invoke-WebRequest -UseBasicParsing "$releases/$tag/$name" -OutFile $file
    } catch {
      Write-Warning 'The download stopped before it finished. Try again.'
      return
    }

    # Windows PowerShell started from PowerShell 7 can't find Get-FileHash.
    $stream = [IO.File]::OpenRead($file)
    $bytes = [Security.Cryptography.SHA256]::Create().ComputeHash($stream)
    $stream.Dispose()
    $actual = [BitConverter]::ToString($bytes).Replace('-', '')

    if ($actual -ne $expected) {
      Write-Warning 'The download doesn''t match the file that was released, so nothing was installed. Try again.'
      return
    }

    try {
      # Not -Wait: it would also wait for the app the installer opens.
      $installer = Start-Process $file -PassThru
      # Without a read of Handle, ExitCode stays empty.
      $null = $installer.Handle
      $installer.WaitForExit()
    } catch {
      Write-Warning "Windows didn't open the installer. See $site/#windows-wont-open-it"
      return
    }

    if ($installer.ExitCode -ne 0) {
      Write-Warning 'The installer stopped before it finished. Try again.'
      return
    }

    Write-Host 'Unimatrix Zero is installed and open. Next time, open it from the Start menu.'
  } catch {
    Write-Warning "Something went wrong, so Unimatrix Zero wasn't installed. Download it from $site instead."
  } finally {
    Remove-Item -Recurse -Force $folder -ErrorAction SilentlyContinue
  }
}

Install-UnimatrixZero
