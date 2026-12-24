"""Relays one public image feed that browsers can't read directly (it sends no CORS headers).

Everything else, including all video analysis, happens in the visitor's browser.
"""

import json
import urllib.request

from fastapi import FastAPI, HTTPException, Response

app = FastAPI(title="Smart Traffic image relay", docs_url=None, redoc_url=None, openapi_url=None)

SINGAPORE = {"2701", "2702", "2704", "4703", "4712", "4713"}


def fetch(url: str):
    # data.gov.sg refuses Python's default client name, so say who is asking.
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "smart-traffic-demo/3.0"}), timeout=6)


@app.get("/api/still/{camera_id}")
def still(camera_id: str):
    """Only these fixed cameras and the official image host are reachable."""
    if camera_id not in SINGAPORE:
        raise HTTPException(404, "Unknown camera.")
    try:
        with fetch("https://api.data.gov.sg/v1/transport/traffic-images") as r:
            cameras = json.load(r)["items"][0]["cameras"]
        url = next(c["image"] for c in cameras if c["camera_id"] == camera_id)
        if not url.startswith("https://images.data.gov.sg/"):
            raise ValueError("unexpected image host")
        with fetch(url) as r:
            image = r.read(4_000_000)
    except Exception:
        raise HTTPException(502, "Singapore's camera service didn't answer.")
    return Response(image, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=15, s-maxage=20"})
