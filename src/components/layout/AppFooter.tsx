export function AppFooter() {
  return (
    <footer className="mt-12 flex flex-wrap items-center justify-between gap-2 border-t border-(--line) pt-5 text-xs text-(--ink-3)">
      <p>
        © {new Date().getFullYear()} AbsoluteCRM · Built for landscaping teams
      </p>
      <p className="flex gap-4">
        <a
          href="mailto:support@absolutecrm.app"
          className="text-(--ink-3) no-underline hover:text-(--ink)"
        >
          Support
        </a>
        <span>Data is isolated per company</span>
      </p>
    </footer>
  )
}
