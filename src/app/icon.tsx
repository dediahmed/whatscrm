import { ImageResponse } from "next/og";

// Replaces the default Next.js favicon with the Agent CRM geometric
// monogram on an obsidian tile.

export const runtime = "edge";
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#090b10",
          borderRadius: 8,
          border: "1px solid rgba(255,255,255,0.16)",
        }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path
            d="M12 3L4.5 20h3.6l1.55-3.8h4.7L15.9 20h3.6L12 3zm-1.15 10.2L12 9.4l1.15 3.8h-2.3z"
            fill="#f7f9f9"
          />
          <circle cx="18.6" cy="5.4" r="2.2" fill="#ff8964" />
        </svg>
      </div>
    ),
    { ...size },
  );
}
