import { useEffect, useMemo, useState } from "react";
import { Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { Button, Select, type SelectOption } from "../ui";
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
  SettingGroup,
  SettingPill,
  SettingRow,
  TactileScrubSlider,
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
 * 触感滑块行：使用 TactileScrubSlider 替代原生 range input，
 * 颜色与圆角自动跟随当前主题（毛玻璃 / 马卡龙）。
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
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-[12.5px]">
        <span className="font-bold text-ink truncate">
          {label}
          <span className="font-normal text-[11px] text-ink-muted ml-1.5 hidden sm:inline">
            {hint}
          </span>
        </span>
        <span className="font-mono font-bold text-ink tabular-nums shrink-0">
          {value.toFixed(decimals)}
          {unit}
        </span>
      </div>
      <TactileScrubSlider
        ariaLabel={label}
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={onChange}
      />
      <div className="flex justify-between text-[10px] font-mono text-faint tabular-nums">
        <span>
          {min.toFixed(decimals)}
          {unit}
        </span>
        <span>
          {max.toFixed(decimals)}
          {unit}
        </span>
      </div>
    </div>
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
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      {/* 左侧 5 列：音色选择与试听 */}
      <div
        data-setting-id="speech-voice"
        className="lg:col-span-5 p-4 rounded-2xl sb-well flex flex-col justify-between gap-4"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[10.5px] font-mono font-bold text-ink-muted tracking-wider">
                朗读音色
              </div>
              <div className="text-[13px] font-bold text-ink mt-0.5">
                系统提供 {voices.length} 个原生音色
              </div>
            </div>
            {voices.length === 0 ? (
              <SettingPill tone="amber">列表加载中</SettingPill>
            ) : settings.voiceURI ? (
              <SettingPill>{pickedVoice?.name ?? "已指定"}</SettingPill>
            ) : (
              <SettingPill tone="green">自动选择</SettingPill>
            )}
          </div>

          <div>
            <div className="text-[11.5px] font-semibold text-ink-2 mb-1.5">
              当前音色
            </div>
            <Select
              value={settings.voiceURI}
              onChange={(value) => saveSpeechSettings({ voiceURI: value })}
              options={voiceOptions}
              className={`w-full ${SETTING_SELECT_CLS}`}
              placeholder="跟随朗读语言自动选择"
              title="朗读用的系统音色"
              menuMinWidth={260}
            />
          </div>

          <p className="text-[11.5px] leading-relaxed text-ink-muted">
            音色来自操作系统自带语音引擎（无音频文件）。仅影响译文与笔记的「朗读」按钮，不改变系统音效音量。
          </p>
        </div>

        <div className="flex items-center gap-2 pt-2 border-t border-line-soft">
          <Button
            variant="default"
            size="sm"
            className="flex-1"
            onClick={() => speak(sampleText, speakLang)}
          >
            <Play size={13} />
            试听示例
          </Button>
          <Tooltip content="恢复默认音色与参数">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                stopSpeaking();
                setSettings(saveSpeechSettings(SPEECH_DEFAULTS));
              }}
              disabled={isDefault}
            >
              <RotateCcw size={13} />
              恢复默认
            </Button>
          </Tooltip>
        </div>
      </div>

      {/* 右侧 7 列：语速、音调与音量触感滑块 */}
      <div
        data-setting-id="speech-params"
        className="lg:col-span-7 p-4 rounded-2xl sb-well flex flex-col justify-between gap-4"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-mono font-bold text-ink-muted tracking-wider">
            语速、音调与音量（改动即时生效，无需保存）
          </span>
          <Volume2 size={13} className="text-ink-muted shrink-0" />
        </div>

        <div className="flex flex-col gap-4">
          <SliderRow
            label="语速"
            hint="笔记与技术文档用 1.1× 通常更顺手"
            value={settings.rate}
            min={SPEECH_LIMITS.rate.min}
            max={SPEECH_LIMITS.rate.max}
            step={SPEECH_LIMITS.rate.step}
            unit="×"
            onChange={(rate) => saveSpeechSettings({ rate })}
          />
          <SliderRow
            label="音调"
            hint="越低越沉稳，1.0 为默认音高"
            value={settings.pitch}
            min={SPEECH_LIMITS.pitch.min}
            max={SPEECH_LIMITS.pitch.max}
            step={SPEECH_LIMITS.pitch.step}
            onChange={(pitch) => saveSpeechSettings({ pitch })}
          />
          <SliderRow
            label="音量"
            hint="相对系统音量，1.00 为满格"
            value={settings.volume}
            min={SPEECH_LIMITS.volume.min}
            max={SPEECH_LIMITS.volume.max}
            step={SPEECH_LIMITS.volume.step}
            onChange={(volume) => saveSpeechSettings({ volume })}
          />
        </div>
      </div>
    </div>
  );
}
