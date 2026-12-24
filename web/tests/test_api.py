import io
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from fastapi.testclient import TestClient
from api import index

client = TestClient(index.app)


def feed(monkeypatch, image_url):
    listing = json.dumps({"items": [{"cameras": [{"camera_id": "2704", "image": image_url}]}]}).encode()
    monkeypatch.setattr(index, "fetch", lambda url: io.BytesIO(listing if "traffic-images" in url and "api." in url else b"jpeg"))


def test_relays_a_known_camera(monkeypatch):
    feed(monkeypatch, "https://images.data.gov.sg/a.jpg")
    r = client.get("/api/still/2704")
    assert r.status_code == 200 and r.content == b"jpeg" and "s-maxage" in r.headers["cache-control"]


def test_refuses_unknown_cameras():
    assert client.get("/api/still/9999").status_code == 404


def test_refuses_images_from_other_hosts(monkeypatch):
    feed(monkeypatch, "https://evil.example/a.jpg")
    assert client.get("/api/still/2704").status_code == 502
