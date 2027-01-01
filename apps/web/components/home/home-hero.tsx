/** Centered welcome line and enlarged composer on the New page; `.home-enter` is the page's one enter animation (CSS, so it never waits for hydration). */
export function HomeHero({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="home-enter flex min-h-[calc(100dvh-110px)] flex-col justify-center pb-16">
      <h1 className="text-center text-2xl font-normal leading-8 lg:text-[28px]">{title}</h1>
      <div className="mx-auto mt-8 w-full max-w-[780px]">{children}</div>
    </div>
  );
}
