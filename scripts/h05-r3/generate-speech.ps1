param(
  [Parameter(Mandatory = $true)]
  [string]$OutputDir
)

$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
Add-Type -AssemblyName System.Speech

function Get-PcmWavDurationSeconds([string]$Path) {
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  if ($bytes.Length -lt 12 -or [System.Text.Encoding]::ASCII.GetString($bytes, 0, 4) -ne 'RIFF' -or [System.Text.Encoding]::ASCII.GetString($bytes, 8, 4) -ne 'WAVE') {
    throw ('Generated speech file is not a RIFF/WAVE file: ' + $Path)
  }
  $offset = 12
  $byteRate = $null
  $dataSize = $null
  while ($offset + 8 -le $bytes.Length) {
    $chunkId = [System.Text.Encoding]::ASCII.GetString($bytes, $offset, 4)
    $chunkSize = [BitConverter]::ToUInt32($bytes, $offset + 4)
    $chunkStart = $offset + 8
    if ($chunkStart + $chunkSize -gt $bytes.Length) { throw ('Truncated generated speech WAV chunk: ' + $Path) }
    if ($chunkId -eq 'fmt ') {
      if ($chunkSize -lt 16) { throw ('Invalid generated speech WAV fmt chunk: ' + $Path) }
      $byteRate = [BitConverter]::ToUInt32($bytes, $chunkStart + 8)
    }
    if ($chunkId -eq 'data') { $dataSize = $chunkSize }
    $offset = $chunkStart + $chunkSize + ($chunkSize % 2)
  }
  if (-not $byteRate -or $byteRate -le 0 -or $null -eq $dataSize) {
    throw ('Generated speech WAV is missing fmt/data duration fields: ' + $Path)
  }
  return [Math]::Round(([double]$dataSize / [double]$byteRate), 6)
}

$format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(
  16000,
  [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
  [System.Speech.AudioFormat.AudioChannel]::Mono
)

$rows = @()
$cases = @(
  @{ Id = 'speech-cal-01'; Split = 'calibration'; Rate = -1; Text = 'The weather is changing outside today. I can hear people talking nearby while the wind moves through the trees. Please leave the window open for a moment.' },
  @{ Id = 'speech-cal-02'; Split = 'calibration'; Rate = 0; Text = 'A person is speaking clearly in a quiet room. The next sentence is different, and the microphone records the voice with natural pauses between the words.' },
  @{ Id = 'speech-cal-03'; Split = 'calibration'; Rate = 1; Text = 'We are testing locally generated speech. This is a short spoken passage with several different sounds and ordinary conversational phrasing.' },
  @{ Id = 'speech-cal-04'; Split = 'calibration'; Rate = 0; Text = 'Please listen to the spoken words. The speaker is describing the rain outside and the sound of water flowing along the street.' },
  @{ Id = 'speech-test-01'; Split = 'test'; Rate = -1; Text = 'This is an independent speech sample for the acoustic classifier. The speaker talks about a quiet station, a passing train, and the sound of rain.' },
  @{ Id = 'speech-test-02'; Split = 'test'; Rate = 0; Text = 'A different sentence is spoken here. The voice should be recognized as speech even when other environmental sounds are not present.' },
  @{ Id = 'speech-test-03'; Split = 'test'; Rate = 1; Text = 'The microphone captures a person speaking at a normal pace. The sentence contains several words, short pauses, and changes in intonation.' },
  @{ Id = 'speech-test-04'; Split = 'test'; Rate = 0; Text = 'People are talking in the distance. One person is explaining how the weather changed from a light breeze to steady rain.' },
  @{ Id = 'speech-test-05'; Split = 'test'; Rate = -1; Text = 'The sound of a human voice can be heard over the background. This is a locally synthesized spoken sentence, not a recording from a commercial media source.' },
  @{ Id = 'speech-test-06'; Split = 'test'; Rate = 0; Text = 'Please keep this recording separate from the music test. It contains only a spoken voice and a small amount of room tone.' }
)

foreach ($item in $cases) {
  $path = Join-Path $OutputDir ($item.Id + '.wav')
  $synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
  try {
    $voiceInfo = $synth.Voice
    $synth.Rate = [int]$item.Rate
    $synth.SetOutputToWaveFile($path, $format)
    $synth.Speak([string]$item.Text)
    $synth.SetOutputToNull()
  }
  finally {
    $synth.Dispose()
  }
  $file = Get-Item -LiteralPath $path
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant()
  $durationSeconds = Get-PcmWavDurationSeconds $path
  $rows += [pscustomobject]@{
    id = $item.Id
    file = $path
    sha256 = $hash
    bytes = $file.Length
    split = $item.Split
    expectedLabels = @('speech')
    scenario = 'windows-sapi-locally-generated-speech'
    durationSeconds = $durationSeconds
    sampleRate = 16000
    channels = 1
    syntheticOriginal = $true
    voiceName = $voiceInfo.Name
    voiceCulture = $voiceInfo.Culture.Name
    voiceGender = [string]$voiceInfo.Gender
    voiceAge = [string]$voiceInfo.Age
  }
}

$manifest = [pscustomobject]@{
  schema = 'h05-r3.windows-sapi-speech.v1'
  generator = 'scripts/h05-r3/generate-speech.ps1'
  voices = @($rows | ForEach-Object { $_.voiceName } | Sort-Object -Unique)
  license = 'Locally generated speech from the Windows system TTS voice; no external audio file.'
  rows = $rows
}
$manifestPath = Join-Path $OutputDir 'speech-manifest.json'
$manifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $manifestPath -Encoding UTF8
Write-Output ('H05-R3 generated ' + $rows.Count + ' local Windows SAPI speech clips.')
