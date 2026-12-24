# Hosting this for free

The web app in `web/` needs two free accounts and no paid plan:

| Part | Where it runs | Cost |
| --- | --- | --- |
| Vehicle detection | The visitor's own browser | Nothing |
| Website and accounts API | Vercel, Hobby plan | Free for personal, non-commercial use |
| Accounts database | Neon Postgres, Free plan | Free, no card needed |

A normal "Python server runs YOLO" deployment is hard to host free now. Hugging Face
asks for a paid plan to create Docker Spaces, and Render's free servers are too small and
fall asleep after 15 minutes. Running the model in the browser avoids both problems.

## 1. Put the code on GitHub

Commit and push the project. `web/public/models/yolov8n.onnx` (12 MB) must be included;
the site can't detect anything without it.

## 2. Create the database

1. Sign up at [neon.com](https://neon.com) with GitHub.
2. Create a project. For the region, pick one in the eastern US: Vercel runs functions there by default.
3. Press **Connect**, leave **Connection pooling** on, and copy the string that starts with `postgresql://`.

Treat that string like a password. Never commit it.

## 3. Deploy the site

1. Sign up at [vercel.com](https://vercel.com) with GitHub and choose **Hobby**.
2. Choose **Add New > Project** and import `Smart-Traffic-System`.
3. Set **Root Directory** to `web`. This matters: the root folder holds the old Streamlit app, whose packages are far too large for Vercel.
4. Under **Environment Variables**, add `DATABASE_URL` with the string from Neon.
5. Press **Deploy**.

Tables are created the first time someone uses an account. Every later push to `main` redeploys the site.

## 4. Check it

- Open the site in a private window. A camera should be playing with boxes on it within a few seconds of the model loading.
- Create an account, save a report, sign out and back in, and confirm the report is still there.
- Open it on your phone.
- If accounts say they "aren't set up", `DATABASE_URL` is missing. Add it in the project settings, then redeploy.

## Limits worth knowing

- **Traffic:** Hobby includes 100 GB a month. A first visit downloads roughly 20 MB, so that is around 5,000 new visitors.
- **Cameras go offline.** They belong to the road authorities. On arrival the site skips dead ones and, if no video camera is in daylight, opens a recording and says so.
- **Night in both cities:** from about 01:00 to 08:00 UTC (06:30 to 13:30 in India) London and California are both dark, so visitors see the recording first. Singapore still images are live then.
- **Password reset** isn't built, because it needs an email service.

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

Accounts use a local SQLite file when `DATABASE_URL` isn't set. Add `?cpu` to the address to test without a graphics card.

Tests:

```powershell
npm test
```

```powershell
.venv\Scripts\python -m pytest tests
```
