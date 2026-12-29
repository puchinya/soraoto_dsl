// What went wrong, in the words of the user, for the row at the bottom and the banner of a phone.
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { inJapanese } from "../i18n/problems.ts";
import { useDesk } from "../stores/desk.ts";
import { useSession } from "../stores/session.ts";

export function useNews() {
  const { t, locale } = useI18n(), desk = useDesk(), store = useSession();
  const say = (message: string) => (locale.value === "ja" ? inJapanese(message) : message);
  /** What did not sound, and the track where the user can do something about it. */
  const failed = computed(() => { const f = store.state.rendering?.failed[0], channel = f?.id.split("/")[0]; return f && { why: `${f.plugin}: ${say(f.reason)}`, channel: desk.song?.channels.some((c) => c.name === channel) ? channel : undefined }; });
  const textOf = ({ key, values: v = {} }: typeof store.state.status) => t(key, "detail" in v ? { ...v, detail: say(String(v.detail)) } : v);
  return { say, failed, textOf };
}
