/** Both studios check project access before rendering. Signed-out readers may have a public link. */
export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return children;
}
