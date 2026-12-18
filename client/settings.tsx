import { useCallback, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc, useSettings, useTranslation, type PluginSurfaceProps } from "@getpaseo/plugin/client";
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
import { ListProfilesRpc, type PaseoProfileInfo } from "../shared/rpc";
import { messages } from "./i18n";
import { routerSettings, type RouterSettings } from "../shared/settings";

type ReadySettings = Extract<SettingsState<typeof routerSettings.schema>, { status: "ready" }>;

const MAX_PROFILES = 8;

interface FormValues {
  judgeProvider: RouterSettings["judgeProvider"];
  accountId: string;
  authToken: string;
  model: RouterSettings["model"];
  typesafeApiKey: string;
  typesafeModel: string;
  autoRoute: boolean;
  minConfidence: string;
  timeoutMs: string;
  maxTaskChars: string;
  paseoProfileIds: string[];
}

function toForm(values: RouterSettings): FormValues {
  return {
    judgeProvider: values.judgeProvider,
    accountId: values.accountId,
    authToken: values.authToken,
    model: values.model,
    typesafeApiKey: values.typesafeApiKey,
    typesafeModel: values.typesafeModel,
    autoRoute: values.autoRoute,
    minConfidence: String(values.minConfidence),
    timeoutMs: String(values.timeoutMs),
    maxTaskChars: String(values.maxTaskChars),
    paseoProfileIds: [...values.paseoProfileIds],
  };
}

function numberFromText(text: string): number {
  return text.trim() === "" ? Number.NaN : Number(text);
}

function fromForm(form: FormValues): { ok: true; values: RouterSettings } | { ok: false; error: string } {
  const parsed = routerSettings.schema.safeParse({
    judgeProvider: form.judgeProvider,
    accountId: form.accountId,
    authToken: form.authToken,
    model: form.model,
    typesafeApiKey: form.typesafeApiKey,
    typesafeModel: form.typesafeModel,
    autoRoute: form.autoRoute,
    minConfidence: numberFromText(form.minConfidence),
    timeoutMs: numberFromText(form.timeoutMs),
    maxTaskChars: numberFromText(form.maxTaskChars),
    paseoProfileIds: form.paseoProfileIds,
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

const makeStyles = (theme: PluginSurfaceProps["theme"]) => ({
  text: { color: theme.colors.foreground },
  muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
  error: { color: theme.colors.statusDanger },
  profileRow: {
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1 ?? theme.colors.surface0,
    marginBottom: 8,
  },
  profileRowSelected: {
    borderColor: theme.colors.accent ?? theme.colors.foreground,
  },
  profileHeader: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "space-between" as const },
  profileName: { color: theme.colors.foreground, fontWeight: "600" as const, fontSize: 14 },
  profileMeta: { color: theme.colors.foregroundMuted, fontSize: 12, marginTop: 2 },
  profileNotes: { color: theme.colors.foregroundMuted, fontSize: 12, marginTop: 4 },
  check: { color: theme.colors.foreground, fontSize: 12 },
  selectedSummary: { color: theme.colors.foregroundMuted, fontSize: 12, marginBottom: 6 },
});

type Styles = ReturnType<typeof makeStyles>;

export function RouterSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(routerSettings);
  const { t } = useTranslation(messages);
  const styles = useMemo(() => makeStyles(theme), [theme]);

  if (settings.status === "loading") {
    return <Text style={styles.text}>{t("loading")}</Text>;
  }
  if (settings.status !== "ready") {
    return (
      <SettingsSection title={t("title")}>
        <Text style={styles.text}>{settings.error}</Text>
        <SettingsAction label={t("tryAgain")} actionLabel={t("reload")} onPress={settings.reload} />
        {settings.status === "invalid" ? (
          <SettingsAction
            label={t("restoreDefaults")}
            actionLabel={t("reset")}
            onPress={settings.reset}
          />
        ) : null}
      </SettingsSection>
    );
  }
  return <SettingsForm settings={settings} styles={styles} t={t} theme={theme} />;
}

type Translate = ReturnType<typeof useTranslation<typeof messages.resources.en>>["t"];

function SettingsForm({
  settings,
  styles,
  t,
  theme,
}: {
  settings: ReadySettings;
  styles: Styles;
  t: Translate;
  theme: PluginSurfaceProps["theme"];
}) {
  const [form, setForm] = useState<FormValues>(() => toForm(settings.values));
  const [error, setError] = useState<string | null>(null);
  // SettingsInput seeds its text at mount, so remount the inputs when the draft is replaced.
  const [inputKey, setInputKey] = useState(0);

  const listProfiles = useRpc(ListProfilesRpc);
  const profilesQuery = useQuery({
    queryKey: ["agent-router", "paseo-profiles"],
    queryFn: () => listProfiles({}),
    staleTime: 30_000,
  });
  const profiles: PaseoProfileInfo[] = profilesQuery.data?.profiles ?? [];

  const update = useCallback(
    <K extends keyof FormValues>(key: K, value: FormValues[K]) =>
      setForm((current) => ({ ...current, [key]: value })),
    [],
  );

  const toggleProfile = useCallback(
    (id: string) => {
      setForm((current) => {
        const selected = current.paseoProfileIds.includes(id);
        if (selected) {
          return { ...current, paseoProfileIds: current.paseoProfileIds.filter((x) => x !== id) };
        }
        if (current.paseoProfileIds.length >= MAX_PROFILES) {
          setError(t("profilesLimit"));
          return current;
        }
        setError(null);
        return { ...current, paseoProfileIds: [...current.paseoProfileIds, id] };
      });
    },
    [t],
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
  const providerOptions = [
    { label: t("providerCloudflare"), value: "cloudflare" as const },
    { label: t("providerTypesafe"), value: "typesafe" as const },
  ];
  const clefOptions = [
    { label: t("clefFlash"), value: "clef-flash" as const },
    { label: t("clef"), value: "clef" as const },
  ];

  return (
    <>
      <SettingsSection title={t("judgeSection")}>
        <SettingsCard>
          <SettingsSelect
            label={t("providerLabel")}
            value={form.judgeProvider}
            options={providerOptions}
            disabled={settings.saving}
            onValueChange={(value) => update("judgeProvider", value)}
          />
          {form.judgeProvider === "cloudflare" ? (
            <>
              <SettingsInput
                key={`accountId-${inputKey}`}
                label={t("accountIdLabel")}
                initialValue={form.accountId}
                placeholder={t("accountIdPlaceholder")}
                disabled={settings.saving}
                onChangeText={(value) => update("accountId", value)}
              />
              <SettingsInput
                key={`authToken-${inputKey}`}
                label={t("authTokenLabel")}
                initialValue={form.authToken}
                placeholder={t("authTokenPlaceholder")}
                secureTextEntry
                disabled={settings.saving}
                onChangeText={(value) => update("authToken", value)}
              />
              <SettingsSelect
                label={t("clefModelLabel")}
                value={form.model}
                options={clefOptions}
                disabled={settings.saving}
                onValueChange={(value) => update("model", value)}
              />
            </>
          ) : (
            <>
              <SettingsInput
                key={`typesafeApiKey-${inputKey}`}
                label={t("typesafeKeyLabel")}
                initialValue={form.typesafeApiKey}
                placeholder={t("typesafeKeyPlaceholder")}
                secureTextEntry
                disabled={settings.saving}
                onChangeText={(value) => update("typesafeApiKey", value)}
              />
              <SettingsInput
                key={`typesafeModel-${inputKey}`}
                label={t("typesafeModelLabel")}
                initialValue={form.typesafeModel}
                placeholder={t("typesafeModelPlaceholder")}
                disabled={settings.saving}
                onChangeText={(value) => update("typesafeModel", value)}
              />
            </>
          )}
        </SettingsCard>
        <View>
          <Text style={styles.muted}>{t("providerHint")}</Text>
          <Text style={[styles.muted, { marginTop: 4 }]}>
            {form.judgeProvider === "typesafe" ? t("typesafeHint") : t("credentialsHint")}
          </Text>
        </View>
      </SettingsSection>

      <SettingsSection title={t("routingSection")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("autoRouteLabel")}
            value={form.autoRoute}
            disabled={settings.saving}
            onValueChange={(value) => update("autoRoute", value)}
          />
          <SettingsInput
            key={`minConfidence-${inputKey}`}
            label={t("minConfidenceLabel")}
            initialValue={form.minConfidence}
            disabled={settings.saving}
            onChangeText={(value) => update("minConfidence", value)}
          />
          <SettingsInput
            key={`timeoutMs-${inputKey}`}
            label={t("timeoutLabel")}
            initialValue={form.timeoutMs}
            disabled={settings.saving}
            onChangeText={(value) => update("timeoutMs", value)}
          />
          <SettingsInput
            key={`maxTaskChars-${inputKey}`}
            label={t("maxTaskCharsLabel")}
            initialValue={form.maxTaskChars}
            disabled={settings.saving}
            onChangeText={(value) => update("maxTaskChars", value)}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("profilesSection")}>
        <SettingsCard>
          <View>
            <Text style={styles.muted}>{t("profilesHint")}</Text>
          </View>
          <Text style={[styles.selectedSummary, { marginTop: 8 }]}>
            {t("profilesSelected", { count: form.paseoProfileIds.length })}
          </Text>
          {profilesQuery.isLoading ? (
            <Text style={styles.muted}>{t("profilesLoading")}</Text>
          ) : profiles.length === 0 ? (
            <Text style={styles.muted}>{profilesQuery.data?.error ?? t("profilesEmpty")}</Text>
          ) : (
            profiles.map((profile) => {
              const selected = form.paseoProfileIds.includes(profile.id);
              return (
                <Pressable
                  key={profile.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  disabled={settings.saving}
                  onPress={() => toggleProfile(profile.id)}
                  style={[styles.profileRow, selected ? styles.profileRowSelected : null]}
                >
                  <View style={styles.profileHeader}>
                    <Text style={styles.profileName}>{profile.name}</Text>
                    <Text style={styles.check}>{selected ? t("profilesSelectedAction") : t("profilesSelect")}</Text>
                  </View>
                  <Text style={styles.profileMeta}>
                    {profile.provider} / {profile.model ?? t("profilesNoModel")}
                  </Text>
                  <Text style={styles.profileNotes}>{profile.notes ?? t("profilesNoNotes")}</Text>
                </Pressable>
              );
            })
          )}
          <SettingsAction
            label={t("profilesRefresh")}
            actionLabel="↻"
            disabled={profilesQuery.isFetching}
            onPress={() => void profilesQuery.refetch()}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsCard>
        <SettingsAction
          label={t("saveChanges")}
          actionLabel={t("save")}
          disabled={settings.saving}
          onPress={save}
        />
        <SettingsAction
          label={t("discardEdits")}
          actionLabel={t("discard")}
          disabled={settings.saving}
          onPress={discard}
        />
        <SettingsAction
          label={t("restoreDefaults")}
          actionLabel={t("reset")}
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
