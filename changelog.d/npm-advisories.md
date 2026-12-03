### Security

- **React Router is updated past three new advisories.** 7.18.7 replaces
  7.18.3. None of the three could reach Púca, which uses React Router's
  browser-only router and none of the server features they concern, but the
  update takes the affected code out of the app anyway. The build tools
  cross-spawn and ws are updated too; tar stays on 7 because Capacitor needs
  it, and only ever unpacks Capacitor's own templates (docs/NPM_ADVISORIES.md).
