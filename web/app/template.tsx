/** Every page arrives with a short fade and rise (a template re-mounts on each navigation). CSS only: the text of the
 * pre-rendered page shows before any script has run. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="rise">{children}</div>;
}
