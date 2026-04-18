import "./globals.css";

export const metadata = {
  title: "Clinical Trial Matcher",
  description: "NSCLC trial eligibility matching",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
