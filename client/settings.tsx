import { useCallback, useMemo, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import type { SettingsState } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { routerSettings, type RouterSettings } from "../shared/settings";

type ReadySettings = Extract<SettingsState<typeof routerSettings.schema>, { status: "ready" }>;

const MODEL_OPTIONS = [
  { label: "clef-flash — fast, cheap, 24K context", value: "clef-flash" },
  { label: "clef — 64K context, about 6x the cost", value: "clef" },
] as const;

const CANDIDATE_PLACEHOLDER = `[
  {
    "id": "claude",
    "provider": "claude",
    "description": "Complex reasoning, architecture and debugging."
  }
]`;

interface FormValues {
  accountId: string;
  authToken: string;
  model: RouterSettings["model"];
  autoRoute: boolean;
  minConfidence: string;
  timeoutMs: string;
  maxTaskChars: string;
  candidatesJson: string;
}

function toForm(values: RouterSettings): FormValues {
  return {
    accountId: values.accountId,
    authToken: values.authToken,
    model: values.model,
    autoRoute: values.autoRoute,
    minConfidence: String(values.minConfidence),
    timeoutMs: String(values.timeoutMs),
    maxTaskChars: String(values.maxTaskChars),
    candidatesJson: JSON.stringify(values.candidates, null, 2),
  };
}

function numberFromText(text: string): number {
  return text.trim() === "" ? Number.NaN : Number(text);
}

function fromForm(form: FormValues): { ok: true; values: RouterSettings } | { ok: false; error: string } {
  let candidates: unknown;
  try {
    candidates = JSON.parse(form.candidatesJson.trim() === "" ? "[]" : form.candidatesJson);
  } catch (error) {
    return {
      ok: false,
      error: `Candidates must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!Array.isArray(candidates)) {
    return { ok: false, error: "Candidates must be a JSON array." };
  }
  const parsed = routerSettings.schema.safeParse({
    accountId: form.accountId,
    authToken: form.authToken,
    model: form.model,
    autoRoute: form.autoRoute,
    minConfidence: numberFromText(form.minConfidence),
    timeoutMs: numberFromText(form.timeoutMs),
    maxTaskChars: numberFromText(form.maxTaskChars),
    candidates,
  });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const path = issue.path.join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    });
    return { ok: false, error: issues.join("; ") };
  }
  return { ok: true, values: parsed.data };
}

export function RouterSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(routerSettings);
  const styles = useMemo(
    () => ({
      text: { color: theme.colors.foreground },
      muted: { color: theme.colors.foregroundMuted },
      error: { color: theme.colors.statusDanger },
      editor: {
        minHeight: 176,
        padding: 10,
        borderWidth: 1,
        borderRadius: 8,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1 ?? theme.colors.surface0,
        color: theme.colors.foreground,
        textAlignVertical: "top" as const,
      },
    }),
    [theme],
  );

  if (settings.status === "loading") {
    return <Text style={styles.text}>Loading settings…</Text>;
  }
  if (settings.status !== "ready") {
    return (
      <SettingsSection title="Agent router">
        <Text style={styles.text}>{settings.error}</Text>
        <SettingsAction label="Try again" actionLabel="Reload" onPress={settings.reload} />
        {settings.status === "invalid" ? (
          <SettingsAction
            label="Restore default settings"
            actionLabel="Reset"
            onPress={settings.reset}
          />
        ) : null}
      </SettingsSection>
    );
  }
  return <SettingsForm settings={settings} styles={styles} />;
}

type Styles = {
  text: { color: string };
  muted: { color: string };
  error: { color: string };
  editor: object;
};

function SettingsForm({ settings, styles }: { settings: ReadySettings; styles: Styles }) {
  const [form, setForm] = useState<FormValues>(() => toForm(settings.values));
  const [error, setError] = useState<string | null>(null);
  // SettingsInput seeds its text at mount, so remount the inputs when the draft is replaced.
  const [inputKey, setInputKey] = useState(0);

  const update = useCallback(
    <K extends keyof FormValues>(key: K, value: FormValues[K]) =>
      setForm((current) => ({ ...current, [key]: value })),
    [],
  );

  const save = useCallback(async () => {
    const result = fromForm(form);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const saved = await settings.save(result.values, settings.revision);
    if (saved) {
      setError(null);
      setForm(toForm(result.values));
      setInputKey((value) => value + 1);
    }
  }, [form, settings]);

  const discard = useCallback(() => {
    setError(null);
    setForm(toForm(settings.values));
    setInputKey((value) => value + 1);
  }, [settings.values]);

  const resetDefaults = useCallback(async () => {
    if (await settings.reset()) {
      setError(null);
      setForm(toForm(routerSettings.schema.parse({})));
      setInputKey((value) => value + 1);
    }
  }, [settings]);

  const message = error ?? settings.saveError;

  return (
    <>
      <SettingsSection title="Cloudflare">
        <SettingsCard>
          <SettingsInput
            key={`accountId-${inputKey}`}
            label="Account ID"
            initialValue={form.accountId}
            placeholder="Cloudflare account ID"
            disabled={settings.saving}
            onChangeText={(value) => update("accountId", value)}
          />
          <SettingsInput
            key={`authToken-${inputKey}`}
            label="API token"
            initialValue={form.authToken}
            placeholder="Workers AI Read token"
            secureTextEntry
            disabled={settings.saving}
            onChangeText={(value) => update("authToken", value)}
          />
          <SettingsSelect
            label="Decision model"
            value={form.model}
            options={MODEL_OPTIONS}
            disabled={settings.saving}
            onValueChange={(value) => update("model", value as FormValues["model"])}
          />
        </SettingsCard>
        <View>
          <Text style={styles.muted}>
            Credentials are stored in this host's Paseo plugin settings. When a field is blank, the
            CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_AUTH_TOKEN environment variables are used instead.
          </Text>
        </View>
      </SettingsSection>

      <SettingsSection title="Routing">
        <SettingsCard>
          <SettingsSwitch
            label="Auto-route when router/task metadata is present"
            value={form.autoRoute}
            disabled={settings.saving}
            onValueChange={(value) => update("autoRoute", value)}
          />
          <SettingsInput
            key={`minConfidence-${inputKey}`}
            label="Minimum confidence (0–1)"
            initialValue={form.minConfidence}
            disabled={settings.saving}
            onChangeText={(value) => update("minConfidence", value)}
          />
          <SettingsInput
            key={`timeoutMs-${inputKey}`}
            label="Timeout (ms)"
            initialValue={form.timeoutMs}
            disabled={settings.saving}
            onChangeText={(value) => update("timeoutMs", value)}
          />
          <SettingsInput
            key={`maxTaskChars-${inputKey}`}
            label="Max task characters"
            initialValue={form.maxTaskChars}
            disabled={settings.saving}
            onChangeText={(value) => update("maxTaskChars", value)}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Candidate agents">
        <SettingsCard>
          <SettingsRow
            label="Candidates (JSON)"
            hint="Array of { id, provider, model?, description }. The description is the only thing the model knows about each agent."
          >
            <TextInput
              accessibilityLabel="Candidates JSON"
              multiline
              autoCapitalize="none"
              autoCorrect={false}
              value={form.candidatesJson}
              placeholder={CANDIDATE_PLACEHOLDER}
              editable={!settings.saving}
              onChangeText={(value) => update("candidatesJson", value)}
              style={styles.editor}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsCard>
        <SettingsAction
          label="Save changes"
          actionLabel="Save"
          disabled={settings.saving}
          onPress={save}
        />
        <SettingsAction
          label="Discard unsaved edits"
          actionLabel="Discard"
          disabled={settings.saving}
          onPress={discard}
        />
        <SettingsAction
          label="Restore default settings"
          actionLabel="Reset"
          disabled={settings.saving}
          onPress={resetDefaults}
        />
      </SettingsCard>
      {message ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {message}
        </Text>
      ) : null}
    </>
  );
}
