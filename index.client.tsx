import type { PluginClientContext } from "@getpaseo/plugin/client";
import { RouterSettingsScreen } from "./client/settings";

export default function contribute(client: PluginClientContext) {
  client.addSettingsScreen({
    id: "settings",
    title: "Agent router",
    icon: "Route",
    Component: RouterSettingsScreen,
  });
  return () => {};
}
