from services.agent.voice.tts import AudioResult


class EdgeTTS:
    id='edge'
    async def synthesize(self,text,options):
        import edge_tts
        from aiohttp import ClientError
        chunks=[]
        try:
            async for part in edge_tts.Communicate(text,options['name'],rate=f"{round((options.get('speed',1)-1)*100):+d}%",pitch=f"{options.get('edge_pitch',0):+d}Hz").stream():
                if part['type']=='audio':
                    chunks.append(part['data'])
        except (ClientError, edge_tts.exceptions.EdgeTTSException, TimeoutError) as error:
            raise ValueError('Edge TTS 暂时无法合成，请检查网络后重试。') from error
        return AudioResult(b''.join(chunks),'edge','audio/mpeg')
