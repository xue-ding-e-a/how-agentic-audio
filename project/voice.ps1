$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$v=New-Object System.Speech.Synthesis.SpeechSynthesizer
$v.SelectVoice('Microsoft Huihui Desktop')
while ($null -ne ($line=[Console]::ReadLine())) {
 $m=New-Object IO.MemoryStream
 try {
 $v.SetOutputToWaveStream($m)
 $v.Speak([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line)))
 $v.SetOutputToNull()
 [Console]::WriteLine([Convert]::ToBase64String($m.ToArray()))
 } catch { [Console]::WriteLine('') } finally { $m.Dispose() }
}
