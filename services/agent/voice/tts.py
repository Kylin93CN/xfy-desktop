import base64
import io
import json
import wave
from dataclasses import dataclass
from ..providers.base import run_process


@dataclass
class AudioResult:
    audio: bytes
    provider: str
    mime_type: str = 'audio/wav'

    def metadata(self):
        result = {'provider': self.provider, 'mime_type': self.mime_type}
        if self.audio.startswith(b'RIFF'):
            with wave.open(io.BytesIO(self.audio)) as wav:
                result.update(sample_rate=wav.getframerate(), duration_ms=round(wav.getnframes()*1000/wav.getframerate()))
        return result






class WindowsTTS:
    id = 'windows'

    async def health(self):
        script="Add-Type -AssemblyName System.Speech;$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;try{[Console]::Out.Write(@($s.GetInstalledVoices() | Where-Object {$_.Enabled}).Count)}finally{$s.Dispose()}"
        encoded=base64.b64encode(script.encode('utf-16-le')).decode('ascii')
        try:
            code,out,_=await run_process(['powershell.exe','-NoProfile','-NonInteractive','-EncodedCommand',encoded],timeout=5)
            available=code==0 and int(out.strip())>0
        except Exception:available=False
        return {'available':available,'message':'Windows 系统音色可用' if available else '未检测到可用的 Windows 系统音色'}

    async def synthesize(self,text,options):
        script = r'''
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding
$ErrorActionPreference='Stop'
$request=[Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -AssemblyName System.Speech
$s=New-Object System.Speech.Synthesis.SpeechSynthesizer
$memory=New-Object System.IO.MemoryStream
try {
 $voice=$s.GetInstalledVoices() | Where-Object {$_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'zh-CN'} | Select-Object -First 1
 if ($voice) {$s.SelectVoice($voice.VoiceInfo.Name)}
 $s.Rate=[int]$request.rate
 $s.SetOutputToWaveStream($memory)
 $s.Speak([string]$request.text)
 $s.SetOutputToNull()
 [Console]::Out.Write([Convert]::ToBase64String($memory.ToArray()))
} finally {$s.Dispose();$memory.Dispose()}
'''
        encoded = base64.b64encode(script.encode('utf-16-le')).decode('ascii')
        request = json.dumps({'text':text,'rate':round((options.get('speed',1)-1)*5)},ensure_ascii=False).encode('utf-8')
        code,out,_ = await run_process(['powershell.exe','-NoProfile','-NonInteractive','-EncodedCommand',encoded],stdin=request,timeout=20)
        if code:raise ValueError('Windows 系统语音不可用，请检查已安装音色。')
        try:audio=base64.b64decode(out.strip(),validate=True)
        except ValueError:raise ValueError('Windows 系统语音没有返回有效音频。') from None
        return AudioResult(audio,self.id)


SOVITS_SAMPLING={'temperature':1.,'top_p':1.,'top_k':5}


def sovits_sampling(options):
    return {key:options.get(key,value) for key,value in SOVITS_SAMPLING.items()}
