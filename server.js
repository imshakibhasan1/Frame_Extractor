const express = require("express");
const multer = require("multer");
const ffmpeg = require("fluent-ffmpeg");
const ffmpegPath = require("ffmpeg-static");
const archiver = require("archiver");
const path = require("path");
const fs = require("fs");

// Point fluent-ffmpeg at the bundled binary (no system install needed)
ffmpeg.setFfmpegPath(ffmpegPath);

const app = express();
const PORT = process.env.PORT || 8080;

// Use absolute paths — relative paths can break depending on CWD in container
const UPLOAD_DIR = path.join(__dirname, "uploads");
const FRAMES_DIR = path.join(__dirname, "frames");

// Ensure required directories exist at startup
[UPLOAD_DIR, FRAMES_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// Multer: store uploads in absolute path, limit to 500MB
const upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: 500 * 1024 * 1024 },
});

app.use(express.static("public"));

// Serve extracted frames as static files
app.use("/frames", express.static(FRAMES_DIR));

// List all extracted frames
app.get("/frames-list", (req, res) => {
  try {
    const files = fs
      .readdirSync(FRAMES_DIR)
      .filter((f) => f.endsWith(".png"))
      .sort();
    res.json(files);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Download all frames as a ZIP
app.get("/download-frames", (req, res) => {
  const files = fs
    .readdirSync(FRAMES_DIR)
    .filter((f) => f.endsWith(".png"));

  if (files.length === 0) {
    return res.status(404).json({ error: "No frames to download." });
  }

  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", 'attachment; filename="frames.zip"');

  const archive = archiver("zip", { zlib: { level: 6 } });
  archive.on("error", (err) => res.status(500).end(err.message));
  archive.pipe(res);

  files.forEach((f) =>
    archive.file(path.join(FRAMES_DIR, f), { name: f })
  );

  archive.finalize();
});

// Upload & extract frames
app.post("/upload", upload.single("video"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "No video file provided." });
  }

  const inputPath = req.file.path;
  const outputPattern = path.join(FRAMES_DIR, "frame_%04d.png");

  // Clear old frames before extracting new ones
  fs.readdirSync(FRAMES_DIR)
    .filter((f) => f.endsWith(".png"))
    .forEach((f) => fs.unlinkSync(path.join(FRAMES_DIR, f)));

  console.log("FFmpeg binary:", ffmpegPath);
  console.log("Input:", inputPath);

  ffmpeg(inputPath)
    .outputOptions(["-vf", "fps=1/3"])
    .output(outputPattern)
    .on("end", () => {
      // Clean up uploaded video
      fs.unlink(inputPath, () => {});

      const frameCount = fs
        .readdirSync(FRAMES_DIR)
        .filter((f) => f.endsWith(".png")).length;

      res.json({
        message: `✅ Extracted ${frameCount} frame(s) successfully!`,
        count: frameCount,
      });
    })
    .on("error", (err, stdout, stderr) => {
      // Clean up uploaded video
      fs.unlink(inputPath, () => {});

      console.error("FFmpeg error:", err.message, stderr);
      res.status(500).json({
        error: "FFmpeg error",
        detail: stderr || err.message,
      });
    })
    .run();
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
