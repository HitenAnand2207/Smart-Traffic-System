# Hosting this for free

The web app in `web/` needs one free Vercel account:

| Part | Where it runs | Cost |
| --- | --- | --- |
| Vehicle detection | The visitor's own browser | Nothing |
| Website and a small image relay | Vercel, Hobby plan | Free for personal, non-commercial use |

A normal "Python server runs YOLO" deployment is hard to host free now. Hugging Face
asks for a paid plan to create Docker Spaces, and Render's free servers are too small and
fall asleep after 15 minutes. Running the model in the browser avoids both problems.

## 1. Put the code on GitHub

Commit and push the project. `web/public/models/yolov8n.onnx` (12 MB) must be included;
the site can't detect anything without it.

## 2. Deploy the site

1. Sign up at [vercel.com](https://vercel.com) with GitHub and choose **Hobby**.
2. Choose **Add New > Project** and import `Smart-Traffic-System`.
3. Set **Root Directory** to `web`. This matters: the root folder holds the old Streamlit app, whose packages are far too large for Vercel.
4. Press **Deploy**.

Every later push to `main` redeploys the site.

## 3. Check it

- Open the site in a private window. A camera should be playing with boxes on it within a few seconds of the model loading.
- Save a report, reload the page, and confirm it is still under **Saved reports**.
- Open it on your phone.

## Limits worth knowing

- **Traffic:** Hobby includes 100 GB a month. A first visit downloads roughly 20 MB, so that is around 5,000 new visitors.
- **Cameras go offline.** They belong to the road authorities. On arrival the site skips dead ones and, if no video camera is in daylight, opens a recording and says so.
- **Night in both cities:** from about 01:00 to 08:00 UTC (06:30 to 13:30 in India) London and California are both dark, so visitors see the recording first. Singapore still images are live then.
- **Saved reports** live in each visitor's browser, so they don't follow anyone to another device.

## Run it on your computer

In `web/`, once:

```powershell
npm install
```

```powershell
python -m venv .venv; .venv\Scripts\python -m pip install -r requirements-dev.txt
```

Then in two terminals, both in `web/`:

```powershell
.venv\Scripts\python -m uvicorn api.index:app --port 8010
```

```powershell
npm run dev
```

Add `?cpu` to the address to test without a graphics card.

Tests:

```powershell
npm test
```

```powershell
.venv\Scripts\python -m pytest tests
```
