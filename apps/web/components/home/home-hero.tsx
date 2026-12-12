/** The welcome line and composer; `.home-enter` is the page's one enter animation (CSS, so it never waits for hydration). */
export function HomeHero({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="home-enter">
      <h1 className="pt-8 text-center text-2xl font-normal leading-7 lg:pt-14">{title}</h1>
      <div className="mx-auto mt-8 max-w-3xl">{children}</div>
    </div>
  );
}
