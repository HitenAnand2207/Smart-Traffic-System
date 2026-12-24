export function About() {
  return (
    <section className="page prose">
      <h1>How it works</h1>
      <p>Public road cameras stream straight to your browser. The vehicle detector runs there too, on your own graphics card or processor, so no server ever handles the video. That is also why this site costs nothing to run and doesn’t slow down when several people use it.</p>
      <h2>From picture to numbers</h2>
      <ol>
        <li>YOLOv8n, exported to ONNX, finds cars, buses, trucks, motorcycles and bicycles in each frame.</li>
        <li>A ByteTrack-style tracker gives each vehicle a lasting identity. Uncertain detections may continue a track but never start one.</li>
        <li>Paths are timed on the video’s own clock, so speeds stay right even on a slow computer.</li>
        <li>Counts, speeds, stopped vehicles, close approaches and a short projection are worked out from those paths.</li>
      </ol>
      <h2>What to trust</h2>
      <p>Counts are solid in daylight and weaker at night, in rain, or far from the camera. Speeds need care. The app learns the slope of the road from how large cars look at different distances, but it can’t know how far a camera is zoomed in. At Park Mead that was measured from the lane markings, and the median estimate there is within 15% of the speed those markings show. Every other camera is uncalibrated, and its speed could be off by half or more. Treat events as prompts to look, not as proof of an incident.</p>
      <h2>Privacy</h2>
      <p>Your webcam and uploaded videos stay on your device. Accounts store a name, an email address, a scrypt-hashed password and the reports you save. Delete the account and all of it goes.</p>
      <h2>Sources</h2>
      <p>London: powered by TfL Open Data. Contains OS data © Crown copyright and database rights 2016, and Geomni UK Map data © and database rights 2019. California: Caltrans. Singapore: Land Transport Authority via data.gov.sg, under the Singapore Open Data Licence. Detector: Ultralytics YOLOv8, AGPL-3.0.</p>
      <p><a href="https://github.com/HitenAnand2207/Smart-Traffic-System">Source code on GitHub</a></p>
    </section>
  )
}
