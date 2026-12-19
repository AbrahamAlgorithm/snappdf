import { useCallback, useEffect, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { saveAs } from 'file-saver';
import { Brush, Check, ClipboardPaste, Copy, Download, SquareDashed, Undo2 } from 'lucide-react';
import { CoverStage } from '@/components/CoverStage';
import { Button, Dialog, IconButton, Panel, Row, Spinner, ToolShell, UploadCard, useDocName, Workbench } from '@/components/toolkit';
import { coverPicture, newCoverId, openPicture, pictureName, type Cover, type Picture } from '@/lib/redactImage';
import { getTool } from '@/lib/site';
import { cn } from '@/lib/utils';
import { useReportWork } from '@/lib/work';

const tool = getTool('redact-image');

const ACCEPT = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/webp': ['.webp'],
  'image/avif': ['.avif'],
  'image/bmp': ['.bmp'],
  'image/heic': ['.heic'],
  'image/heif': ['.heif'],
};

const BRUSHES = [
  { size: 12, label: 'Thin brush', dot: 'size-1.5' },
  { size: 24, label: 'Medium brush', dot: 'size-2.5' },
  { size: 44, label: 'Thick brush', dot: 'size-4' },
];

type Work = { marks: Cover[]; past: Cover[][] };
const EMPTY: Work = { marks: [], past: [] };

const canPaste = !!navigator.clipboard && 'read' in navigator.clipboard;
const canCopy = !!navigator.clipboard && 'write' in navigator.clipboard && typeof ClipboardItem !== 'undefined';
const pasteKeys = /Mac/.test(navigator.platform) ? '⌘V' : 'Ctrl+V';

export default function RedactImage() {
  const [picture, setPicture] = useState<(Picture & { name: string }) | null>(null);
  const [{ marks, past }, setWork] = useState<Work>(EMPTY);
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<'box' | 'brush'>('box');
  const [brush, setBrush] = useState(24);
  const [drawing, setDrawing] = useState(true);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // a new picture that came in while this one has things covered
  const [waiting, setWaiting] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const job = useRef(0);
  const doc = useDocName(`redacted-${picture?.name ?? 'picture'}`);
  const touch = matchMedia('(pointer: coarse)').matches;
  useReportWork(tool.id, !!picture);

  const clear = () => {
    if (picture) URL.revokeObjectURL(picture.url);
    setWork(EMPTY);
    setSelected(null);
    setProblem(null);
    setCopied(false);
    doc.forget();
  };

  const open = async (file: File) => {
    const id = ++job.current;
    setProblem(null);
    setLoading(true);
    try {
      const opened = await openPicture(file);
      if (id !== job.current) return URL.revokeObjectURL(opened.url);
      clear();
      setPicture({ ...opened, name: pictureName(file.name) });
    } catch (err) {
      if (id !== job.current) return;
      console.error('Picture open error', err);
      setProblem('We couldn’t open this picture. Try a JPG, PNG, WEBP or HEIC file.');
    } finally {
      if (id === job.current) setLoading(false);
    }
  };

  // uploads, drops and pastes all come in here
  const take = (file: File | undefined, missing: string) => {
    if (!file) setProblem(missing);
    else if (marks.length) setWaiting(file);
    else open(file);
  };

  const dropzone = useDropzone({
    onDrop: (files) => take(files[0], 'That isn’t a picture we can open. Try a JPG, PNG, WEBP or HEIC file.'),
    accept: ACCEPT,
    multiple: false,
    disabled: loading,
    // with a picture open, the page still takes drops but clicks are for drawing
    noClick: !!picture,
    noKeyboard: !!picture,
  });

  const onPaste = useRef<(e: ClipboardEvent) => void>(() => {});
  onPaste.current = (e) => {
    if (loading || (e.target instanceof Element && e.target.closest('input:not([type=file]), textarea'))) return;
    e.preventDefault();
    take(
      [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name)),
      'There’s no picture in what you pasted. Copy a screenshot or a picture, then paste again.',
    );
  };
  useEffect(() => {
    const listen = (e: ClipboardEvent) => onPaste.current(e);
    window.addEventListener('paste', listen);
    return () => window.removeEventListener('paste', listen);
  }, []);

  // for phones, where there are no keys to paste with
  const pasteFromButton = async () => {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) return take(new File([await item.getType(type)], 'image.png', { type }), '');
      }
      setProblem('There’s no picture to paste. Copy a screenshot or a picture first, then try again.');
    } catch (err) {
      console.error('Paste error', err);
      setProblem(`Your browser didn’t let us paste. ${touch ? 'Allow it and try again, or choose the picture instead.' : `Press ${pasteKeys} instead.`}`);
    }
  };

  // every change goes through here, so undo has something to go back to
  const change = useCallback((next: (marks: Cover[]) => Cover[]) => {
    setWork((w) => ({ marks: next(w.marks), past: [...w.past.slice(-49), w.marks] }));
    setCopied(false);
  }, []);

  const undo = useCallback(() => {
    setWork((w) => (w.past.length ? { marks: w.past[w.past.length - 1], past: w.past.slice(0, -1) } : w));
    setSelected(null);
    setCopied(false);
  }, []);

  const remove = useCallback(
    (id: string) => {
      change((all) => all.filter((m) => m.id !== id));
      setSelected(null);
    },
    [change],
  );

  // delete takes out the picked mark, and cmd or ctrl and z steps back
  useEffect(() => {
    if (!picture || waiting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input:not([type=file]), textarea')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (selected && (e.key === 'Backspace' || e.key === 'Delete')) {
        e.preventDefault();
        remove(selected);
      } else if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picture, waiting, selected, undo, remove]);

  const reset = () => {
    job.current++;
    clear();
    setPicture(null);
    setLoading(false);
  };

  const replaceDialog = (
    <Dialog open={!!waiting} onClose={() => setWaiting(null)} labelledBy="replace-picture-title">
      <h2 id="replace-picture-title" className="text-[20px] font-semibold tracking-[-0.02em]">
        Start on the new picture?
      </h2>
      <p className="mt-1.5 text-[14px] leading-relaxed text-ink/60">It takes the place of this one, and what you’ve covered here goes with it.</p>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setWaiting(null)}>
          Keep this one
        </Button>
        <Button
          variant="primary"
          onClick={() => {
            if (waiting) open(waiting);
            setWaiting(null);
          }}
        >
          Use the new one
        </Button>
      </div>
    </Dialog>
  );

  if (!picture) {
    return (
      <ToolShell tool={tool}>
        <UploadCard
          tool={tool}
          dropzone={dropzone}
          title={touch ? 'Add a picture to redact' : 'Paste, drop or choose a picture'}
          hint={
            touch
              ? 'Choose a screenshot or photo, or paste one you’ve copied. You’ll cover what you want to hide next.'
              : `Press ${pasteKeys} to paste a screenshot, or drag a picture here. You’ll cover what you want to hide next.`
          }
          button="Choose picture"
          formats="JPG, PNG, WEBP, HEIC, AVIF or BMP"
          busy={loading ? 'Opening your picture…' : null}
          notice={problem}
          extra={
            canPaste && (
              <Button
                variant="outline"
                size="lg"
                onClick={(e) => {
                  e.stopPropagation();
                  pasteFromButton();
                }}
              >
                <ClipboardPaste size={18} />
                Paste
              </Button>
            )
          }
        />
      </ToolShell>
    );
  }

  const extension = picture.type === 'image/jpeg' ? '.jpg' : '.png';
  const ratio = picture.width / picture.height;

  const download = async () => {
    setProblem(null);
    setSaving(true);
    try {
      saveAs(await coverPicture(picture, marks), doc.name + extension);
    } catch (err) {
      console.error('Picture save error', err);
      setProblem('We couldn’t save this picture. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const copy = async () => {
    setProblem(null);
    setSaving(true);
    try {
      // safari only allows this straight after a tap, so it gets the promise and not the finished picture
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': coverPicture(picture, marks, 'image/png') })]);
      setCopied(true);
    } catch (err) {
      console.error('Picture copy error', err);
      setProblem('We couldn’t copy this picture. Download it instead.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ToolShell tool={tool} doc={{ name: doc.name, onRename: doc.rename, extension, onChange: saving ? undefined : reset }} onDelete={saving ? undefined : reset} what="this picture">
      <div {...dropzone.getRootProps({ tabIndex: -1, className: cn('min-h-[calc(100vh-65px)] outline-none', dropzone.isDragActive && 'bg-line') })}>
        <input {...dropzone.getInputProps()} />
        <Workbench
          panel={
            <Panel
              title="Redact"
              footer={
                <div className="flex gap-2">
                  {canCopy && (
                    <Button variant="outline" size="lg" className="flex-1 px-4" disabled={!marks.length || saving} onClick={copy}>
                      {copied ? <Check size={18} /> : <Copy size={18} />}
                      {copied ? 'Copied' : 'Copy'}
                    </Button>
                  )}
                  <Button variant="primary" size="lg" className="flex-1 px-4" disabled={!marks.length || saving} onClick={download}>
                    <Download size={18} />
                    Download
                  </Button>
                </div>
              }
            >
              <p className="mt-3 text-[13px] leading-relaxed text-ink/55">
                {mode === 'box' ? 'Drag a box over what you want to hide. Tap anything you’ve covered to change or remove it.' : 'Paint over what you want to hide.'}
              </p>
              {loading && (
                <p role="status" className="mt-4 flex items-center gap-2 text-[13px] text-ink/60">
                  <Spinner className="size-4" />
                  Opening your picture…
                </p>
              )}
              {problem && (
                <p role="alert" className="mt-4 rounded-[16px] bg-red-50 px-4 py-3 text-[13px] leading-relaxed text-red-700">
                  {problem}
                </p>
              )}
              <dl className="mt-5 space-y-2.5 text-[14px]">
                <Row label="Covered" value={marks.length ? `${marks.length} ${marks.length === 1 ? 'spot' : 'spots'}` : 'Nothing yet'} />
                <Row label="Picture" value={`${picture.width} × ${picture.height}`} />
              </dl>
              <p className="mt-5 rounded-[16px] bg-subtle px-4 py-3 text-[13px] leading-relaxed text-ink/60">
                You get a new picture with the black burned in, so nobody can uncover what’s under it. Hidden details like the photo’s location are left out too.
              </p>
              <span role="status" className="sr-only">
                {copied ? 'Picture copied' : ''}
              </span>
            </Panel>
          }
        >
          <div className="sticky top-[76px] z-30 flex flex-wrap items-center gap-1.5 rounded-[20px] bg-card p-2">
            <div role="group" aria-label="Cover with" className="flex gap-0.5 rounded-full bg-subtle p-0.5">
              {(
                [
                  ['box', 'Box', SquareDashed],
                  ['brush', 'Brush', Brush],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={mode === id}
                  onClick={() => {
                    setMode(id);
                    setSelected(null);
                  }}
                  className={cn('flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors', mode === id ? 'bg-canvas shadow-sm' : 'text-ink/60 hover:text-ink')}
                >
                  <Icon size={15} />
                  {label}
                </button>
              ))}
            </div>
            {mode === 'brush' && (
              <div role="group" aria-label="Brush size" className="flex">
                {BRUSHES.map(({ size, label, dot }) => (
                  <IconButton key={size} label={label} size="sm" aria-pressed={brush === size} onClick={() => setBrush(size)} className={brush === size ? 'bg-subtle' : undefined}>
                    <span className={cn('rounded-full bg-ink', dot)} />
                  </IconButton>
                ))}
              </div>
            )}
            <div className="ml-auto flex items-center gap-1">
              {touch && (
                <Button size="sm" variant={drawing ? 'primary' : 'outline'} onClick={() => setDrawing(!drawing)} title="Switch between covering things and scrolling or zooming the picture">
                  {drawing ? 'Drawing' : 'Scrolling'}
                </Button>
              )}
              <IconButton label="Undo" size="sm" disabled={!past.length} onClick={undo}>
                <Undo2 size={17} />
              </IconButton>
              <Button
                variant="ghost"
                size="sm"
                disabled={!marks.length}
                onClick={() => {
                  change(() => []);
                  setSelected(null);
                }}
              >
                Clear
              </Button>
            </div>
          </div>

          <div className="py-5">
            <CoverStage
              ratio={ratio}
              // the whole picture fits on screen, unless it's so tall that it would be too thin to work on
              maxWidth={`max(420px, min(${picture.width}px, calc((100vh - 190px) * ${ratio})))`}
              boxes={marks.filter((m) => m.kind === 'box')}
              strokes={marks.filter((m) => m.kind === 'brush')}
              selected={selected}
              drawing={drawing}
              brush={mode === 'brush' ? brush : undefined}
              onBegin={() => change((all) => all)}
              onAdd={(box) => {
                const mark: Cover = { id: newCoverId(), kind: 'box', ...box };
                change((all) => [...all, mark]);
                setSelected(mark.id);
              }}
              onStroke={(stroke) => change((all) => [...all, { id: newCoverId(), kind: 'brush', ...stroke }])}
              onChange={(id, box) => setWork((w) => ({ ...w, marks: w.marks.map((m) => (m.id === id ? { ...m, ...box } : m)) }))}
              onSelect={setSelected}
              onRemove={remove}
            >
              <img src={picture.url} alt="Your picture" draggable={false} className="pointer-events-none absolute inset-0 size-full" />
            </CoverStage>
          </div>
        </Workbench>
      </div>
      {replaceDialog}
    </ToolShell>
  );
}
