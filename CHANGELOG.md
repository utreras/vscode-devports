# Changelog

## 0.1.5

- The bulk-kill confirmation names any port that never answered HTTP, since that
  one may be a database or a debugger rather than a dev server. Answering ports
  are listed first, and the confirm button carries the count.
- Killing a single port names it instead of counting it.

## 0.1.4

- Health checks are cached per process. A server that answered is never asked
  again, so the poll no longer writes a request into every dev server's log.
  A port that stays silent is retried five times and then left alone.
- Rows show the runtime next to the project name.
- The dropdown's refresh button forces a re-check.

## 0.1.3

- Each row in the dropdown now carries its own coloured status dot. Icons written
  as `$(name)` inside a label always render monochrome, so the dot moved to
  `iconPath`, which is the only place the renderer applies a theme colour.
- The status bar separates ports with commas and collapses to "N active" past three.
- Health reads "listening" rather than "not answering" when the check is disabled.

## 0.1.2

- The empty state reads "All inactive" behind a hollow dot, so idle no longer
  borrows the prohibition sign that means "unsupported" elsewhere.

## 0.1.1

- The dropdown opens immediately. It used to rescan and wait out the health-check
  timeout before painting, which cost a full second when any port was silent.
- Ports are identified by project name instead of the `lsof` command, which
  truncates to nine characters and reports every JS server as `node`.
- Process lookups are memoised per pid.

## 0.1.0

First release.

- Status bar item with a measured three-state dot: idle, serving, starting.
- Dropdown listing every listening port in range with its process, pid, HTTP status
  and working directory.
- Per-row actions: open in browser, copy URL, `SIGTERM`, `SIGKILL`.
- Kill-all across the watched ranges, behind a confirmation.
- Configurable port ranges, refresh interval and health check.
