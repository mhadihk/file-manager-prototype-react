import { useState, useEffect, useRef } from "react";

const API_BASE = "http://localhost:3000/v2/file-management";
const AUTH_TOKEN = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjb20iOiJiNTdlM2JhMS1lMmM3LTRiZTktOTQ2Yi0yYmU2MzEyZTRhMjQiLCJzZXMiOiJkYWNjOTNlOC0wMmRhLTQ3NTMtYWNhNy1lYWY2N2I3YTA1NmQiLCJpYXQiOjE3NjI4NjUyMDgsImV4cCI6MTc2MzIyNTIwOCwic3ViIjoiZDI3MzI0OTAtNDhlYy00NDBjLTgxZjYtMmUxYzdmNWQxMjE1In0.LUsfAygGQ1Xoh69vFq_KU-8zUt1JjzKXQEyEjEHnz5Q";
const CHUNK_SIZE = 10 * 1024 * 1024; // 10 MB

export default function App() {
  const [uploads, setUploads] = useState([]);
  const [files, setFiles] = useState([]);
  const [dragActive, setDragActive] = useState(false);
  const [pagination, setPagination] = useState({});
  const dropRef = useRef();

  useEffect(() => {
    fetchFiles();
  }, []);


  async function handleDownload(fileId) {
    try {
      const res = await fetch(`${API_BASE}/files/${fileId}/download`, {
        headers: { Authorization: `Bearer ${AUTH_TOKEN}` },
      });
      if (!res.ok) throw new Error("Failed to get download URL");

      const { url, fileName, contentType } = await res.json();

      // Open the signed S3 URL in a new tab
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.target = "_blank";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      console.error("❌ Download failed:", err);
      alert("Could not download the file. Please try again.");
    }
  }

  async function fetchFiles(page = 1, limit = 10) {
    try {
      const res = await fetch(`${API_BASE}/files?page=${page}&limit=${limit}`, {
        headers: {
          Authorization: `Bearer ${AUTH_TOKEN}`
        },
      });
      if (!res.ok) throw new Error("Failed to fetch files");

      const data = await res.json();
      setFiles(data.items || []);
      setPagination(data.meta || {});
    } catch (err) {
      console.error("❌ Failed to load file list:", err);
    }
  }


  async function deleteFile(fileId) {
    if (!window.confirm("Delete this file?")) return;
    try {
      const res = await fetch(`${API_BASE}/files/${fileId}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${AUTH_TOKEN}`,
          "Content-Type": "application/json",
        },
      });
      if (!res.ok) throw new Error("Delete failed");
      await fetchFiles();
    } catch (err) {
      console.error("❌ Delete error:", err);
    }
  }

  async function computeChecksumSHA256(blob) {
    const buffer = await blob.arrayBuffer();
    const hashBuffer = await window.crypto.subtle.digest("SHA-256", buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return btoa(String.fromCharCode(...hashArray));
  }

  async function uploadFile(file) {
    setUploads((prev) => [...prev, { name: file.name, progress: 0 }]);
    try {
      // INIT
      const initRes = await fetch(`${API_BASE}/init`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${AUTH_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contentType: file.type,
          fileName: file.name,
          fileSize: file.size,
        }),
      });
      if (!initRes.ok) throw new Error("Init failed");
      const initData = await initRes.json();
      const { uploadId, key, recommendedPartSize } = initData;
      const chunkSize = recommendedPartSize || CHUNK_SIZE;
      const totalParts = Math.ceil(file.size / chunkSize);
      const uploadedParts = [];

      // UPLOAD PARTS
      for (let partNumber = 1; partNumber <= totalParts; partNumber++) {
        const start = (partNumber - 1) * chunkSize;
        const end = Math.min(start + chunkSize, file.size);
        const blobPart = file.slice(start, end);

        const urlRes = await fetch(`${API_BASE}/${uploadId}/presigned-url`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${AUTH_TOKEN}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            partNumber,
            fileName: file.name,
            contentType: file.type,
            key,
          }),
        });
        const { url } = await urlRes.json();

        const checksum = await computeChecksumSHA256(blobPart);
        const uploadRes = await fetch(url, {
          method: "PUT",
          headers: { "x-amz-checksum-sha256": checksum },
          body: blobPart,
        });
        const eTag = uploadRes.headers.get("ETag")?.replace(/"/g, "");
        uploadedParts.push({ PartNumber: partNumber, ETag: eTag });

        setUploads((prev) =>
          prev.map((u) =>
            u.name === file.name
              ? { ...u, progress: Math.round((partNumber / totalParts) * 100) }
              : u
          )
        );
      }

      // COMPLETE
      await fetch(`${API_BASE}/complete/${uploadId}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${AUTH_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          key,
          parts: uploadedParts,
          expectedFileSize: file.size,
        }),
      });

      setUploads((prev) =>
        prev.map((u) =>
          u.name === file.name ? { ...u, progress: 100 } : u
        )
      );
      fetchFiles(); // refresh list
    } catch (err) {
      console.error("Upload failed:", err);
      alert(`Upload failed: ${err.message}`);
    }
  }

  function handleFiles(selectedFiles) {
    [...selectedFiles].forEach(uploadFile);
  }

  function handleFileChange(e) {
    handleFiles(e.target.files);
  }

  function handleDragEnter(e) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(true);
  }

  function handleDragLeave(e) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
  }

  function handleDragOver(e) {
    e.preventDefault();
    e.stopPropagation();
  }

  function handleDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 p-8">
      <h1 className="text-3xl font-bold text-blue-600 mb-8 text-center">
        File Management Prototype
      </h1>

      {/* Drag-and-drop zone */}
      <div
        ref={dropRef}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        className={`border-2 border-dashed rounded-2xl p-10 text-center transition-all duration-200 ${dragActive
          ? "border-blue-500 bg-blue-50 scale-105"
          : "border-gray-300 bg-white hover:bg-gray-50"
          }`}
      >
        <p className="text-lg text-gray-600 mb-2">
          Drag and drop files here, or click to browse
        </p>
        <input
          type="file"
          multiple
          onChange={handleFileChange}
          className="hidden"
          id="fileInput"
        />
        <label
          htmlFor="fileInput"
          className="inline-block mt-3 px-4 py-2 bg-blue-500 text-white rounded-lg cursor-pointer hover:bg-blue-600 transition"
        >
          Choose Files
        </label>
      </div>

      {/* Upload progress */}
      {uploads.length > 0 && (
        <div className="mt-8 bg-white shadow rounded-2xl p-6 border border-gray-100">
          <h2 className="text-lg font-semibold mb-3">Uploads</h2>
          {uploads.map((u) => (
            <div key={u.name} className="mb-4">
              <div className="flex justify-between text-sm mb-1">
                <span>{u.name}</span>
                <span>{u.progress}%</span>
              </div>
              <div className="w-full bg-gray-200 h-2 rounded-full overflow-hidden">
                <div
                  className="h-2 bg-blue-500 transition-all"
                  style={{ width: `${u.progress}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* File list */}
      <div className="mt-8 bg-white shadow rounded-2xl p-6 border border-gray-100">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-lg font-semibold">Uploaded Files</h2>
          <div className="flex items-center gap-2">
            <button
              onClick={() => fetchFiles(pagination.currentPage - 1)}
              disabled={pagination.currentPage <= 1}
              className="text-sm bg-gray-100 hover:bg-gray-200 disabled:opacity-50 text-gray-700 px-3 py-1 rounded-lg"
            >
              Prev
            </button>
            <span className="text-sm text-gray-600">
              Page {pagination.currentPage || 1} / {pagination.totalPages || 1}
            </span>
            <button
              onClick={() => fetchFiles(pagination.currentPage + 1)}
              disabled={
                !pagination.totalPages ||
                pagination.currentPage >= pagination.totalPages
              }
              className="text-sm bg-gray-100 hover:bg-gray-200 disabled:opacity-50 text-gray-700 px-3 py-1 rounded-lg"
            >
              Next
            </button>
            <button
              onClick={() => fetchFiles(pagination.currentPage || 1)}
              className="text-sm bg-blue-100 hover:bg-blue-200 text-blue-700 px-3 py-1 rounded-lg"
            >
              Refresh
            </button>
          </div>
        </div>

        {files.length === 0 ? (
          <p className="text-gray-500 text-sm">No files uploaded yet.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {files.map((f) => (
              <div
                key={f.id}
                className="border rounded-xl overflow-hidden bg-gray-50 hover:shadow transition"
              >
                {/* File Preview */}
                {f.contentType?.startsWith("image/") ? (
                  <img
                    src={`${API_BASE}/files/${encodeURIComponent(f.id)}/download`}
                    alt={f.fileName}
                    className="h-32 w-full object-cover"
                  />
                ) : (
                  <div className="h-32 flex items-center justify-center bg-gray-200 text-gray-600 text-sm font-medium">
                    {f.contentType?.split("/")[1]?.toUpperCase() || "FILE"}
                  </div>
                )}

                {/* File Info */}
                <div className="p-3 text-sm flex flex-col gap-1">
                  <p className="font-medium truncate">{f.fileName}</p>
                  <p className="text-gray-500 text-xs">
                    {(f.size / 1024).toFixed(1)} KB • {f.contentType}
                  </p>
                  <p className="text-gray-400 text-xs">
                    Uploaded by <span className="font-medium text-gray-600">{f.uploadedBy || "N/A"}</span>
                  </p>
                  <p className="text-gray-400 text-xs">
                    {new Date(f.uploadedAt).toLocaleString()}
                  </p>

                  {/* Buttons */}
                  <div className="flex justify-between items-center mt-2">
                    <button
                      onClick={() => handleDownload(f.id)}
                      className="text-blue-600 hover:text-blue-800 text-xs"
                    >
                      Download
                    </button>
                    <button
                      onClick={() => deleteFile(f.id)}
                      className="text-red-500 hover:text-red-700 text-xs"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Pagination Info */}
        {pagination && (
          <div className="mt-4 text-xs text-gray-500 text-center">
            Showing {pagination.itemsCount || 0} of {pagination.totalItems || 0} files
          </div>
        )}
      </div>

    </div>
  );
}

