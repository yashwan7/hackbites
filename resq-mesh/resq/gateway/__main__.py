import logging

import uvicorn

from resq import config

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
uvicorn.run("resq.gateway.app:app", host=config.BIND_HOST, port=config.GATEWAY_PORT, log_level="info")
