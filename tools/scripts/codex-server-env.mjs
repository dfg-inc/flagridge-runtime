import { delimiter, dirname, isAbsolute } from "node:path";

/** Keep host-installed toolchains discoverable without inheriting credentials or approval settings. */
export function codexServerEnv(parent = process.env) {
  const inherited = (parent.PATH ?? "").split(delimiter).filter(isAbsolute);
  const paths = [...new Set([dirname(process.execPath), ...inherited, "/usr/bin", "/bin"])];
  return {
    PATH: paths.join(delimiter),
    ...(parent.HOME ? { HOME: parent.HOME } : {}),
    PRAXIS_SKIP_DOTENV: "1",
  };
}
