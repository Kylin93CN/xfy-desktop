import asyncio
import json
import os
import sys
import threading

import uvicorn

from .app import create_app


def main():
    port=int(os.environ.get('PORT','17431'))
    if not 1<=port<=65535:
        raise ValueError('PORT must be between 1 and 65535')
    app=create_app()
    server=uvicorn.Server(uvicorn.Config(app,host='127.0.0.1',port=port,log_level='warning',access_log=False,
        timeout_graceful_shutdown=5))
    app.state.shutdown=lambda:setattr(server,'should_exit',True)

    def control():
        for line in sys.stdin:
            if line.strip()=='stop':
                server.should_exit=True
                return
            try:
                value=json.loads(line).get('locked')
                loop=getattr(app.state,'loop',None)
                if type(value) is bool and loop is not None:
                    asyncio.run_coroutine_threadsafe(app.state.runtime.set_paused(value),loop)
            except (ValueError,AttributeError):
                pass

    threading.Thread(target=control,daemon=True).start()
    server.run()


if __name__=='__main__':
    main()
