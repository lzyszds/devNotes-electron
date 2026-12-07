import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import Select, { type SelectOption } from "../ui/Select";
import Tooltip from "../ui/Tooltip";
import {
  SPEECH_DEFAULTS,
  SPEECH_LIMITS,
  getSpeechSettings,
  isSpeechSupported,
  listVoices,
  saveSpeechSettings,
  speak,
  stopSpeaking,
  subscribeSpeechSettings,
  subscribeVoices,
  type SpeechSettings,
} from "../../utils/speechSettings";
import {
  SETTING_SELECT_CLS,
  SettingButton,
  SettingGroup,
  SettingPill,
  SettingRow,
} from "./SettingsPrimitives";

/** 常用语种排前面，其余按标签排 —— 中文用户最先要的就是这两类 */
const PREFERRED_LANGS = ["zh", "en"];

/** BCP-47 标签翻成「中文（中国）」这类可读名字，翻不出来就退回原标签 */
function langLabel(tag: string): string {
  try {
    return (
      new Intl.DisplayNames(["zh-CN"], { type: "language" }).of(tag) ?? tag
    );
  } catch {
    return tag;
  }
}

/**
 * 数值滑杆行。
 *
 * 用原生 range（项目里没有 Slider 组件）：轨道与滑块外观由 index.css 的
 * `.settings-range` 统一给靛蓝进度轨道 + 白芯靛蓝滑块，与开关、主按钮同色系。
 */
function SliderRow({
  label,
  hint,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (next: number) => void;
}) {
  const decimals = step < 0.1 ? 2 : 1;
  return (
    <SettingRow
      stack
      label={label}
      description={hint}
      badge={
        <SettingPill className="font-mono tabular-nums">
          {value.toFixed(decimals)}
          {unit}
        </SettingPill>
      }
    >
      <div className="flex items-center gap-3">
        <span className="w-8 shrink-0 text-[11px] font-mono text-faint tabular-nums">
          {min.toFixed(decimals)}
        </span>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label={label}
          /* 进度用 CSS 变量喂给轨道渐变：滑杆本身画不出「已滑过」段 */
          style={
            {
              "--range-pct": Math.min(
                1,
                Math.max(0, (value - min) / (max - min))
              ),
            } as CSSProperties
          }
          className="settings-range flex-1 min-w-0"
        />
        <span className="w-8 shrink-0 text-right text-[11px] font-mono text-faint tabular-nums">
          {max.toFixed(decimals)}
        </span>
      </div>
    </SettingRow>
  );
}

/** 全局设置 · 语音朗读：译文朗读用的音色与语速 */
export default function SpeechPanel() {
  const [settings, setSettings] = useState<SpeechSettings>(getSpeechSettings);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(listVoices);

  useEffect(() => subscribeSpeechSettings(setSettings), []);
  // 音色列表是异步填充的，订阅里会先立刻发一次、再等 voiceschanged
  useEffect(() => subscribeVoices(setVoices), []);
  // 离开这一页就别继续念了
  useEffect(() => stopSpeaking, []);

  // 系统音色动辄上百个，平铺着找太费劲：按语种收进二级菜单，
  // 父项右侧还会挂上该语种下已选的那个音色，收起时也知道选的是谁
  const voiceOptions: SelectOption[] = useMemo(() => {
    const groups = new Map<string, SelectOption[]>();
    for (const voice of voices) {
      const tag = voice.lang || "未知语种";
      const item: SelectOption = { value: voice.voiceURI, label: voice.name };
      const bucket = groups.get(tag);
      if (bucket) bucket.push(item);
      else groups.set(tag, [item]);
    }

    const rank = (tag: string) => {
      const index = PREFERRED_LANGS.indexOf(tag.split("-")[0].toLowerCase());
      return index === -1 ? PREFERRED_LANGS.length : index;
    };

    return [
      { value: "", label: "跟随朗读语言自动选择" },
      ...[...groups.entries()]
        .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
        .map(([tag, children]) => ({
          value: `lang:${tag}`,
          label: langLabel(tag),
          children,
        })),
    ];
  }, [voices]);

  if (!isSpeechSupported()) {
    return (
      <SettingGroup title="语音朗读">
        <SettingRow
          label={
            <span className="inline-flex items-center gap-2">
              <VolumeX size={14} className="text-ink-muted" />
              当前环境不支持语音合成
            </span>
          }
          description="缺少 speechSynthesis 能力，朗读按钮会提示不可用。桌面端与多数浏览器不受影响；打包后的客户端不受影响。"
        />
      </SettingGroup>
    );
  }

  // 试听文案跟着所选音色的语种走，否则用中文音色念英文会很怪
  const pickedVoice = voices.find(
    (voice) => voice.voiceURI === settings.voiceURI
  );
  const speakLang = pickedVoice?.lang ?? "zh-CN";
  const sampleText = speakLang.toLowerCase().startsWith("zh")
    ? "这是一段朗读试听，语速与音调都可以在下面调整。"
    : "This is a speech preview. You can tune the rate and pitch below.";

  const isDefault =
    settings.voiceURI === SPEECH_DEFAULTS.voiceURI &&
    settings.rate === SPEECH_DEFAULTS.rate &&
    settings.pitch === SPEECH_DEFAULTS.pitch &&
    settings.volume === SPEECH_DEFAULTS.volume;

  return (
    <div className="flex flex-col gap-4">
      <SettingGroup title="朗读音色" meta={`系统提供 ${voices.length} 个音色`}>
        <SettingRow
          settingId="speech-voice"
          label="音色"
          badge={
            voices.length === 0 ? (
              <SettingPill tone="amber">列表加载中</SettingPill>
            ) : settings.voiceURI ? (
              <SettingPill>{pickedVoice?.name ?? "已指定"}</SettingPill>
            ) : (
              <SettingPill tone="green">自动选择</SettingPill>
            )
          }
          description="音色来自操作系统自带的语音引擎（没有任何音频文件）。不指定时浏览器会用最默认的那个，多数系统上恰好是最机械的一个 —— 挑一个自然些的通常立竿见影。"
        >
          <Select
            value={settings.voiceURI}
            onChange={(value) => saveSpeechSettings({ voiceURI: value })}
            options={voiceOptions}
            className={`w-[220px] ${SETTING_SELECT_CLS}`}
            placeholder="跟随朗读语言自动选择"
            title="朗读用的系统音色"
            menuMinWidth={280}
          />
        </SettingRow>

        <SettingRow
          label="试听与恢复"
          description={
            voices.length === 0
              ? "系统还没返回音色列表，稍等片刻（不少系统要等首次朗读后才填充）"
              : "用当前音色念一句示例，试完可直接恢复出厂参数"
          }
        >
          <div className="flex items-center gap-2">
            <Tooltip content="恢复默认音色与参数">
              <SettingButton
                onClick={() => {
                  stopSpeaking();
                  setSettings(saveSpeechSettings(SPEECH_DEFAULTS));
                }}
                disabled={isDefault}
              >
                <RotateCcw size={13} />
                恢复默认
              </SettingButton>
            </Tooltip>
            <SettingButton
              variant="primary"
              onClick={() => speak(sampleText, speakLang)}
            >
              <Play size={13} />
              试听
            </SettingButton>
          </div>
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="语速与音量" meta="改动即时生效，无需保存">
        <div data-setting-id="speech-params">
          <SliderRow
            label="语速"
            hint="0.5 慢 · 2.0 快。笔记与技术文档用 1.1 左右通常更顺手"
            value={settings.rate}
            min={SPEECH_LIMITS.rate.min}
            max={SPEECH_LIMITS.rate.max}
            step={SPEECH_LIMITS.rate.step}
            unit="×"
            onChange={(rate) => saveSpeechSettings({ rate })}
          />
          <SliderRow
            label="音调"
            hint="越低越沉稳；1.0 是系统默认音高"
            value={settings.pitch}
            min={SPEECH_LIMITS.pitch.min}
            max={SPEECH_LIMITS.pitch.max}
            step={SPEECH_LIMITS.pitch.step}
            onChange={(pitch) => saveSpeechSettings({ pitch })}
          />
          <SliderRow
            label="音量"
            hint="相对系统音量，1.0 为满格"
            value={settings.volume}
            min={SPEECH_LIMITS.volume.min}
            max={SPEECH_LIMITS.volume.max}
            step={SPEECH_LIMITS.volume.step}
            onChange={(volume) => saveSpeechSettings({ volume })}
          />
        </div>
      </SettingGroup>

      <p className="px-0.5 text-[11.5px] leading-relaxed text-ink-muted flex items-start gap-1.5">
        <Volume2 size={13} className="mt-0.5 shrink-0" />
        朗读只影响译文与笔记的「朗读」按钮，不改变系统音效音量；调整后建议先点一次「试听」再离开。
      </p>
    </div>
  );
}
