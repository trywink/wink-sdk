import Script from "next/script";

export default function Layout({ children }) {
  return (
    <html lang="en">
      <body>
        {children}
        {process.env.NODE_ENV === "development" && <Script src="/api/wink/wink.js" />}
      </body>
    </html>
  );
}
