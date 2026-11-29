'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CodeBlock } from '@/components/ui/code-block';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ChevronDown, ChevronLeft, Code, Download, FileDown, FileText, Flame, GitCompare, GripVertical, Maximize2, Mic, Minimize2, RotateCcw, Search, Volume2, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  DndContext,
  useDraggable,
  useSensor,
  useSensors,
  PointerSensor,
  type DragEndEvent,
  type DragMoveEvent,
} from '@dnd-kit/core';
import {
  ACTIVE_REPO_STORAGE_KEY,
  convertRepoAnalysis,
  createIngestErrorState,
  isRepoAnalysis,
  readActiveRepo,
  rotScoreTier,
  rotScoreMeta,
  quickQuestions,
} from '@/lib/conversion/helpers';
import type { RotScoreMeta } from '@/lib/conversion/helpers';
import {
  getPresetSpecimen,
  isPresetId,
  PRESET_IDS,
} from '@/lib/conversion/specimens';
import type { IngestErrorState, PresetId, Specimen, SpotlightState, WorkspaceNode } from '@/lib/conversion/types';
import type { RepoAnalysis } from '@/lib/repoAnalyzer';
import { IngestProgress } from '@/components/IngestProgress';
import { AuditComparePanel } from '@/components/AuditComparePanel';
import {
  AUDIT_HISTORY_STORAGE_KEY,
  compareAudits,
  readAuditHistory,
  recordAuditSnapshot,
  snapshotFromSpecimen,
  type AuditSnapshot,
} from '@/lib/auditCompare';
import { buildAutopsyReport, reportFileName, reportToHtml, reportToJson, reportToMarkdown } from '@/lib/report';
import type { ApiResponse, RepoFinding } from '@/lib/types';
import SeanceConsole from './SeanceConsole';
import { GraphScopeBar } from './GraphScopeBar';
import {
  buildDisplaySpecimen,
  DEFAULT_SCALE,
  fitCamera,
  fitFocusCamera,
  hiddenFileCount,
  initialGraphCamera,
  keyFileIds,
  MAX_REVEALED,
  MIN_SCALE,
  NODE_HEIGHT,
  NODE_WIDTH,
  type Camera,
  type GraphScope,
} from './graphDisplay';
import { SurgicalPatch, type CachedPatch } from './SurgicalPatch';
import { toast } from '@/components/ui/toast';

const initialTranscript =
  'Select any file node or ask a question aloud to trace downstream dependencies.';

type SpeechRecognitionEventLike = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type SpeechRecognitionErrorEventLike = { error: string };
type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;
type SpeechRecognitionWindow = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

const speechErrorMessages: Record<string, string> = {
  'not-allowed': 'Microphone permission was denied. You can still type a question.',
  'service-not-allowed': 'Microphone permission was denied. You can still type a question.',
  'no-speech': 'No speech was detected. Try again, or type a question instead.',
  'audio-capture': 'No microphone could be accessed. You can still type a question.',
  network: 'Speech recognition could not reach its service. You can still type a question.',
  aborted: 'Voice input was stopped. You can still type a question.',
};

function SampleLinks({ onChoose }: { onChoose: (id: PresetId) => void }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <span>Or open a sample specimen:</span>
      {PRESET_IDS.map((id) => <button key={id} type="button" onClick={() => onChoose(id)} className="rounded-full border border-hairline bg-white px-3 py-1 font-mono text-[11px] text-ink hover:bg-hairline/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">{getPresetSpecimen(id).title.split('/').pop()}</button>)}
    </div>
  );
}

function PresetChoices({ onChoose }: { onChoose?: (id: PresetId) => void }) {
  return (
    <section aria-labelledby="preset-choices-title" className="mx-auto max-w-2xl p-6 sm:p-10">
      <p className="font-mono text-xs text-muted">Workspace source</p>
      <h1 id="preset-choices-title" className="mt-1 font-display text-2xl font-bold">
        Choose a specimen to inspect
      </h1>
      <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted">
        Open a pre-indexed specimen now, or return to the landing page to submit a repository.
      </p>
      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        {PRESET_IDS.map((id) => {
          const specimen = getPresetSpecimen(id);
          return (
            <a
              key={id}
              href={onChoose ? undefined : `/workspace?specimen=${id}`}
              onClick={onChoose ? (event) => { event.preventDefault(); onChoose(id); } : undefined}
              className="rounded-2xl border border-hairline bg-white p-4 text-left transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent"
            >
              <span className="font-mono text-xs text-skyAccent">{specimen.summary}</span>
              <span className="mt-2 block font-display text-[13px] font-medium">{specimen.title}</span>
              <span className="mt-2 block text-xs leading-relaxed text-muted">{specimen.description}</span>
            </a>
          );
        })}
      </div>
    </section>
  );
}

const GRAPH_WIDTH = 1200;
const GRAPH_HEIGHT = 1600;

/** Room the floating chrome (header, toolbar, scope bar) takes from the canvas when fitting the graph. */
function canvasViewport(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1200, height: 700 };
  return { width: Math.max(320, window.innerWidth - 64), height: Math.max(240, window.innerHeight - 200) };
}

/** Shift that moves the nodes' bounding box to the middle of the graph canvas. */
function centerOffset(nodes: { position: { x: number; y: number } }[]): { x: number; y: number } {
  if (nodes.length === 0) return { x: 0, y: 0 };
  const xs = nodes.map((node) => node.position.x);
  const ys = nodes.map((node) => node.position.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs) + NODE_WIDTH;
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys) + NODE_HEIGHT;
  return { x: GRAPH_WIDTH / 2 - (minX + maxX) / 2, y: GRAPH_HEIGHT / 2 - (minY + maxY) / 2 };
}

const DraggableGraphNode = memo(function DraggableGraphNode({
  node,
  position,
  dragOffset,
  selected,
  isSpotlight,
  dimmed,
  impactTag,
  hasPatch = false,
  onSelectNode,
}: {
  node: WorkspaceNode;
  position: { x: number; y: number };
  dragOffset?: { x: number; y: number } | null;
  selected: boolean;
  isSpotlight: boolean;
  dimmed: boolean;
  impactTag?: 'Direct impact' | 'Downstream sink';
  hasPatch?: boolean;
  onSelectNode: (nodeId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: node.id,
  });
  const meta = useMemo(() => rotScoreMeta(node.rotScore), [node.rotScore]);

  return (
    <article
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      data-graph-node
      role="button"
      tabIndex={0}
      aria-label={`${node.name}, ${node.rotScore} rot (${meta.label}), ${node.linesOfCode} lines of code`}
      aria-pressed={selected}
      onClick={(event) => {
        event.stopPropagation();
        onSelectNode(node.id);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        onSelectNode(node.id);
      }}
      className={`absolute flex h-[132px] w-[226px] select-none cursor-canvas-grab flex-col justify-between rounded-2xl border ${
        hasPatch && !selected && !isSpotlight ? 'border-emerald/40' : 'border-hairline'
      } bg-white p-3 shadow-sm transition-shadow hover:shadow-md ${
        isDragging ? 'z-50 shadow-xl ring-2 ring-skyAccent opacity-95' : ''
      } ${selected ? 'ring-2 ring-ink' : isSpotlight ? 'ring-2 ring-skyAccent' : ''} ${
        dimmed ? 'opacity-[.22]' : 'opacity-100'
      }`}
      style={{
        left: position.x,
        top: position.y,
        transform: dragOffset ? `translate3d(${Math.round(dragOffset.x)}px, ${Math.round(dragOffset.y)}px, 0)` : undefined,
        willChange: dragOffset ? 'transform' : undefined,
        touchAction: 'none',
      }}
    >
      {impactTag && <span className="absolute -top-2 left-3 rounded-full bg-skyAccent px-2 py-0.5 font-mono text-[9px] font-medium text-white shadow-sm">{impactTag}</span>}
      {hasPatch && <span className="absolute -top-2 right-3 rounded-full bg-emerald px-2 py-0.5 font-mono text-[9px] font-bold tracking-wide text-white shadow-2xs">{/* patch indicator */}PATCH READY</span>}
      <div className="flex items-start justify-between gap-3 font-mono text-[10px]">
        <div className="flex items-center gap-1.5 text-muted">
          <GripVertical size={13} className="shrink-0 text-muted/50" aria-hidden="true" />
          <span>{node.linesOfCode} lines</span>
        </div>
        <span className={`inline-flex items-center rounded-full px-2 py-0.5 font-semibold text-white shadow-xs ${meta.solidBadgeClass}`}>
          {node.rotScore} rot
        </span>
      </div>
      <div className="min-w-0">
        <h3 className="truncate font-display text-[13px] font-semibold text-ink" title={node.name}>{node.name}</h3>
        <p className="truncate font-mono text-[10px] text-muted" title={node.path}>{node.path}</p>
      </div>
    </article>
  );
});

function GraphViewport({
  specimen,
  selectedNodeId,
  impactOriginId = null,
  resetKey,
  spotlightNodeIds,
  camera,
  isolateHotspots = false,
  visibleNodeIds,
  onCameraChange,
  onSelectNode,
  synthesizedPatches,
}: {
  specimen: Specimen | null;
  selectedNodeId: string | null;
  /** File the blast radius was computed from. Outlives the inspector, so closing it keeps the labels stable. */
  impactOriginId?: string | null;
  /** Changes when the node layout is rebuilt (new specimen or graph scope); clears dragged positions. */
  resetKey: string;
  spotlightNodeIds: string[];
  camera: { x: number; y: number; scale: number };
  isolateHotspots?: boolean;
  visibleNodeIds?: Set<string>;
  onCameraChange: (camera: { x: number; y: number; scale: number }) => void;
  onSelectNode: (nodeId: string | null) => void;
  synthesizedPatches?: Record<string, CachedPatch>;
}) {
  const viewportRef = useRef<HTMLElement>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number; cameraX: number; cameraY: number; moved: boolean } | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const dragTargetRef = useRef<{ id: string; x: number; y: number } | null>(null);
  const panRafRef = useRef<number | null>(null);
  const panTargetRef = useRef<{ x: number; y: number } | null>(null);

  const [nodePositions, setNodePositions] = useState<Record<string, { x: number; y: number }>>({});
  const [activeDrag, setActiveDrag] = useState<{ id: string; x: number; y: number } | null>(null);

  // Dragged positions survive files being revealed; they reset when the layout itself changes.
  useEffect(() => {
    setNodePositions({});
    setActiveDrag(null);
  }, [resetKey]);

  useEffect(() => {
    return () => {
      if (dragRafRef.current !== null) cancelAnimationFrame(dragRafRef.current);
      if (panRafRef.current !== null) cancelAnimationFrame(panRafRef.current);
    };
  }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 4,
      },
    })
  );

  const validNodes = specimen?.nodes ?? [];
  const nodeIds = useMemo(() => new Set(validNodes.map((node) => node.id)), [validNodes]);
  const validEdges = useMemo(() => (specimen?.edges ?? []).filter(
    (edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target),
  ), [specimen?.edges, nodeIds]);
  const positions = useMemo(() => new Map(validNodes.map((node) => [node.id, node])), [validNodes]);
  const spotlight = useMemo(() => new Set(spotlightNodeIds.filter((id) => nodeIds.has(id))), [spotlightNodeIds, nodeIds]);
  const offset = useMemo(() => centerOffset(validNodes), [validNodes]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey) {
        const factor = Math.exp(-event.deltaY * 0.002);
        onCameraChange({ ...camera, scale: Math.max(MIN_SCALE, Math.min(1.8, camera.scale * factor)) });
      } else if (event.shiftKey) {
        const horizontalDelta = event.deltaX || event.deltaY;
        onCameraChange({ ...camera, x: camera.x - horizontalDelta, y: camera.y });
      } else {
        onCameraChange({ ...camera, x: camera.x - event.deltaX, y: camera.y - event.deltaY });
      }
    };
    viewport.addEventListener('wheel', handleWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', handleWheel);
  }, [camera, onCameraChange]);

  const handleDragMove = (event: DragMoveEvent) => {
    if (event.active) {
      dragTargetRef.current = {
        id: String(event.active.id),
        x: event.delta.x / camera.scale,
        y: event.delta.y / camera.scale,
      };
      if (dragRafRef.current === null) {
        dragRafRef.current = requestAnimationFrame(() => {
          dragRafRef.current = null;
          if (dragTargetRef.current) {
            setActiveDrag(dragTargetRef.current);
          }
        });
      }
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    dragTargetRef.current = null;
    const { active, delta } = event;
    const nodeId = String(active.id);
    const baseNode = positions.get(nodeId);
    if (!baseNode) {
      setActiveDrag(null);
      return;
    }
    const current = nodePositions[nodeId] ?? baseNode.position;
    setNodePositions((prev) => ({
      ...prev,
      [nodeId]: {
        x: Math.round(current.x + delta.x / camera.scale),
        y: Math.round(current.y + delta.y / camera.scale),
      },
    }));
    setActiveDrag(null);
  };

  const handleDragCancel = () => {
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    dragTargetRef.current = null;
    setActiveDrag(null);
  };

  // Precompute static edge geometric paths so drag frames do almost zero math
  const staticEdges = useMemo(() => {
    return validEdges.map((edge) => {
      const source = positions.get(edge.source);
      const target = positions.get(edge.target);
      if (!source || !target) return null;
      const sourcePos = nodePositions[edge.source] ?? source.position;
      const targetPos = nodePositions[edge.target] ?? target.position;
      const sourceX = sourcePos.x + NODE_WIDTH;
      const sourceY = sourcePos.y + NODE_HEIGHT / 2;
      const targetX = targetPos.x;
      const targetY = targetPos.y + NODE_HEIGHT / 2;
      const bend = Math.max(48, Math.abs(targetX - sourceX) * 0.45);
      const active = selectedNodeId === edge.source || selectedNodeId === edge.target || spotlight.has(edge.target);
      const spotlightEdge = spotlight.size > 0 && spotlight.has(edge.target);
      const edgeColor = spotlightEdge ? '#0284C7' : active ? '#111113' : '#D4D4D8';
      const hidden = visibleNodeIds && (!visibleNodeIds.has(edge.source) || !visibleNodeIds.has(edge.target));
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceX,
        sourceY,
        targetX,
        targetY,
        edgeColor,
        strokeWidth: selectedNodeId && active ? 1.8 : 1.2,
        opacity: hidden ? 0.08 : 1,
        d: `M ${sourceX} ${sourceY} C ${sourceX + bend} ${sourceY}, ${targetX - bend} ${targetY}, ${targetX} ${targetY}`,
      };
    }).filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [validEdges, positions, nodePositions, selectedNodeId, spotlight, visibleNodeIds]);

  return (
    <DndContext
      sensors={sensors}
      onDragMove={handleDragMove}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <section
        ref={viewportRef}
        tabIndex={0}
        aria-label="Dependency graph. Focus this canvas and use arrow keys to pan. Drag empty space to move the graph."
        onKeyDown={(event) => {
          const deltas: Record<string, { x: number; y: number }> = {
            ArrowLeft: { x: -40, y: 0 },
            ArrowRight: { x: 40, y: 0 },
            ArrowUp: { x: 0, y: -40 },
            ArrowDown: { x: 0, y: 40 },
          };
          const delta = deltas[event.key];
          if (!delta) return;
          event.preventDefault();
          onCameraChange({ ...camera, x: camera.x + delta.x, y: camera.y + delta.y });
        }}
        onPointerDown={(event) => {
          const target = event.target as Element;
          if (target.closest('[data-graph-node]')) return;
          dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, cameraX: camera.x, cameraY: camera.y, moved: false };
          viewportRef.current?.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) return;
          const dx = event.clientX - drag.x;
          const dy = event.clientY - drag.y;
          if (Math.abs(dx) > 4 || Math.abs(dy) > 4) drag.moved = true;
          panTargetRef.current = { x: drag.cameraX + dx, y: drag.cameraY + dy };
          if (panRafRef.current === null) {
            panRafRef.current = requestAnimationFrame(() => {
              panRafRef.current = null;
              if (panTargetRef.current) {
                onCameraChange({ ...camera, x: panTargetRef.current.x, y: panTargetRef.current.y });
              }
            });
          }
        }}
        onPointerUp={(event) => {
          if (panRafRef.current !== null) {
            cancelAnimationFrame(panRafRef.current);
            panRafRef.current = null;
          }
          panTargetRef.current = null;
          const drag = dragRef.current;
          if (drag?.pointerId !== event.pointerId) return;
          if (!drag.moved) onSelectNode(null);
          dragRef.current = null;
          viewportRef.current?.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          if (panRafRef.current !== null) {
            cancelAnimationFrame(panRafRef.current);
            panRafRef.current = null;
          }
          panTargetRef.current = null;
          dragRef.current = null;
        }}
        data-selected-node={selectedNodeId ?? undefined}
        data-spotlight-count={spotlight.size}
        data-camera-x={camera.x}
        data-camera-y={camera.y}
        data-camera-scale={camera.scale}
        className="paper-grid cursor-canvas-grab relative h-full min-h-0 w-full flex-1 select-none touch-none overflow-hidden"
      >
        {specimen ? (
          <div className="absolute left-1/2 top-1/2 h-[1600px] w-[1200px] motion-reduce:transition-none" style={{ willChange: 'transform', transform: `translate(-50%, -50%) translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.scale}) translate(${offset.x}px, ${offset.y}px)` }}>
            <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}`} role="img" aria-label="Edges between source files">
              {staticEdges.map((edge) => {
                let d = edge.d;
                if (activeDrag && (edge.source === activeDrag.id || edge.target === activeDrag.id)) {
                  const sx = edge.source === activeDrag.id ? edge.sourceX + activeDrag.x : edge.sourceX;
                  const sy = edge.source === activeDrag.id ? edge.sourceY + activeDrag.y : edge.sourceY;
                  const tx = edge.target === activeDrag.id ? edge.targetX + activeDrag.x : edge.targetX;
                  const ty = edge.target === activeDrag.id ? edge.targetY + activeDrag.y : edge.targetY;
                  const bend = Math.max(48, Math.abs(tx - sx) * 0.45);
                  d = `M ${sx} ${sy} C ${sx + bend} ${sy}, ${tx - bend} ${ty}, ${tx} ${ty}`;
                }
                return (
                  <path
                    key={edge.id}
                    d={d}
                    fill="none"
                    stroke={edge.edgeColor}
                    strokeWidth={edge.strokeWidth}
                    opacity={edge.opacity}
                  />
                );
              })}
            </svg>
            {validNodes.map((node) => {
              const selected = node.id === selectedNodeId;
              const isSpotlight = spotlight.has(node.id);
              const dimmed = (visibleNodeIds && !visibleNodeIds.has(node.id)) || (isolateHotspots && node.rotScore < 70 && !selected && !isSpotlight);
              const focusId = selectedNodeId ?? impactOriginId;
              const directImpact = focusId !== null && validEdges.some((edge) => edge.source === focusId && edge.target === node.id);
              const impactTag = directImpact ? 'Direct impact' : isSpotlight && node.id !== focusId ? 'Downstream sink' : undefined;
              const basePos = nodePositions[node.id] ?? node.position;
              const dragOffset = activeDrag?.id === node.id ? activeDrag : null;
              const hasPatch = Boolean(synthesizedPatches?.[node.path]);
              return (
                <DraggableGraphNode
                  key={node.id}
                  node={node}
                  position={basePos}
                  dragOffset={dragOffset}
                  selected={selected}
                  isSpotlight={isSpotlight}
                  dimmed={dimmed}
                  impactTag={impactTag}
                  hasPatch={hasPatch}
                  onSelectNode={onSelectNode}
                />
              );
            })}
          </div>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
            <div><p className="font-mono text-xs text-muted">No specimen loaded</p><p className="mt-2 text-sm text-muted">Choose a specimen to begin.</p></div>
          </div>
        )}
      </section>
    </DndContext>
  );
}

export function LegacySeanceSlot({ specimen, onQuickQuestion, onSubmit }: { specimen: Specimen | null; onQuickQuestion?: (question: string) => void; onSubmit?: (question: string) => void }) {
  const questions = specimen ? quickQuestions(specimen) : [];
  const inputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const [transcript, setTranscript] = useState(initialTranscript);
  const [isListening, setIsListening] = useState(false);
  const [speechRecognition, setSpeechRecognition] = useState<SpeechRecognitionConstructor | null>(null);

  useEffect(() => {
    const browserWindow = window as SpeechRecognitionWindow;
    const constructor = browserWindow.SpeechRecognition ?? browserWindow.webkitSpeechRecognition ?? null;
    // Browser feature detection must happen after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    // Wrapped in a function: React calls any function passed to a state setter.
    setSpeechRecognition(() => constructor);
    if (!constructor) setTranscript('Voice input is not supported in this browser. You can still type a question.');
  }, []);

  useEffect(() => () => {
    recognitionRef.current?.abort();
  }, []);

  const stopRecognition = () => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setIsListening(false);
  };

  const showSpeechError = (error: string) => {
    setTranscript(speechErrorMessages[error] ?? 'Speech recognition failed. You can still type a question.');
    stopRecognition();
    inputRef.current?.focus();
  };

  const startRecognition = () => {
    if (!speechRecognition) {
      setTranscript('Voice input is not supported in this browser. You can still type a question.');
      inputRef.current?.focus();
      return;
    }
    const recognition = new speechRecognition();
    recognition.lang = 'en-US';
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const query = Array.from({ length: event.results.length }, (_, index) => event.results[index][0]?.transcript ?? '').join('').trim();
      if (!query) return;
      setTranscript(query);
      stopRecognition();
      onSubmit?.(query);
      inputRef.current?.focus();
    };
    recognition.onerror = (event) => showSpeechError(event.error);
    recognition.onend = () => {
      recognitionRef.current = null;
      setIsListening(false);
    };
    recognitionRef.current = recognition;
    setIsListening(true);
    setTranscript('Listening…');
    try { recognition.start(); } catch { showSpeechError('generic'); }
  };

  const toggleRecognition = () => {
    if (isListening) stopRecognition();
    else startRecognition();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = inputRef.current?.value.trim() ?? '';
    if (query) { setTranscript(query); onSubmit?.(query); }
  };

  return (
    <section aria-labelledby="seance-title" className="absolute bottom-4 left-1/2 z-10 w-[86%] max-w-lg -translate-x-1/2">
      <div className="acctual-window rounded-2xl bg-white/95 p-3 backdrop-blur-md">
        <h2 id="seance-title" className="sr-only">Seance console</h2>
        <p aria-live="polite" className="px-1 text-xs leading-relaxed text-ink">{transcript}</p>
        <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Quick questions">
          {questions.map(({ question }) => <button key={question} type="button" onClick={() => onQuickQuestion?.(question)} className="rounded-full border border-hairline bg-surface px-2.5 py-1 text-left text-[10px] font-medium text-ink transition-colors hover:bg-hairline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">{question}</button>)}
        </div>
        <form onSubmit={handleSubmit} className="mt-3 flex items-center gap-3 border-t border-hairline pt-3">
          <label htmlFor="seance-question" className="sr-only">Ask a question</label>
          <input ref={inputRef} id="seance-question" name="seance-question" type="text" className="min-w-0 flex-1 bg-transparent px-1 py-2 text-xs text-ink placeholder:text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent" placeholder="Ask the code archaeologist…" />
          <button type="submit" className="rounded-full bg-ink px-3 py-2 text-xs font-medium text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">Send</button>
          <button type="button" onClick={toggleRecognition} disabled={!speechRecognition && !isListening} aria-label={isListening ? 'Listening…' : 'Ask by voice'} aria-pressed={isListening} title={speechRecognition ? (isListening ? 'Stop listening' : 'Ask by voice') : 'Voice input is not supported in this browser'} className="rounded-full bg-ink p-2 text-white disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent"><Mic size={14} aria-hidden="true" /></button>
          <div aria-hidden="true" className="flex h-5 items-center gap-1 px-1">{[2, 3.5, 5, 3, 4, 2.5, 4].map((height, index) => <span key={index} className="w-0.5 bg-ink" style={{ height: `${height * 4}px` }} />)}</div>
        </form>
      </div>
    </section>
  );
}

function DetailPanel({
  specimen,
  selectedNodeId,
  onClose,
  onBlastRadius,
  onSelectNode,
  synthesizedPatches,
  onSavePatch,
}: {
  specimen: Specimen | null;
  selectedNodeId: string | null;
  onClose: () => void;
  onBlastRadius: () => void;
  onSelectNode: (nodeId: string) => void;
  synthesizedPatches: Record<string, CachedPatch>;
  onSavePatch: (path: string, patch: CachedPatch) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<'overview' | 'source'>('overview');
  const [highlightRange, setHighlightRange] = useState<{ start: number; end: number } | null>(null);
  const codeRef = useRef<HTMLDivElement>(null);
  const node = specimen?.nodes.find((candidate) => candidate.id === selectedNodeId) ?? null;
  // Preset specimens carry curated sentences; only analyzed files have scanner-confirmed, structured findings.
  const findings: RepoFinding[] = !node ? [] : node.kind === 'ingested' ? node.findings
    : node.findings.map((text) => {
      const line = Number(/^Lines?\s+(\d+)/i.exec(text)?.[1]) || null;
      return { kind: 'ai', line, lines: line === null ? [] : [line], text, suggestion: '', source: 'ai' };
    });
  const notes = node?.kind === 'ingested' ? node.notes : [];
  const code = node?.codeExcerpt ?? '';
  const imports = node ? specimen?.edges.filter((edge) => edge.source === node.id) ?? [] : [];
  const importedBy = node ? specimen?.edges.filter((edge) => edge.target === node.id) ?? [] : [];
  const meta = node ? rotScoreMeta(node.rotScore) : null;
  const hasSynthesizedPatch = node ? Boolean(synthesizedPatches[node.path]) : false;

  useEffect(() => {
    if (tab !== 'source' || highlightRange === null) return;
    const timer = window.setTimeout(() => {
      const target = codeRef.current?.querySelector(`[data-line="${highlightRange.start}"]`);
      if (target) {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [tab, highlightRange]);

  const jumpToFinding = (finding: RepoFinding) => {
    setHighlightRange(finding.line === null ? null : { start: finding.line, end: finding.line });
    setTab('source');
  };

  return <aside aria-label="Specimen detail panel" className={`absolute right-4 top-20 bottom-4 z-20 flex min-h-0 ${expanded ? 'w-[560px]' : 'w-[400px]'} flex-col overflow-hidden rounded-[24px] border border-[#E8E9ED] bg-white/95 shadow-[0_20px_50px_-12px_rgba(17,17,19,0.12)] backdrop-blur-md transition-all duration-200 max-sm:left-4 max-sm:right-4 max-sm:top-20 max-sm:bottom-4 max-sm:w-auto`}>
    <header className="shrink-0 border-b border-hairline bg-white/50 p-3.5 pb-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="rounded-md bg-surface px-2 py-0.5 font-mono text-[9px] font-medium tracking-wider text-muted uppercase">AUTOPSY REPORT</span>
          <span className="truncate font-mono text-[10px] text-muted" title={node?.path}>{node?.path ?? 'Select a file node'}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-label={expanded ? 'Compact sidebar' : 'Expand sidebar'}
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-hairline text-muted transition-colors hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent"
            title={expanded ? 'Compact view' : 'Expand view'}
          >
            {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close specimen detail"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-hairline text-muted transition-colors hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent"
            title="Close inspector"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="mt-1.5 flex items-center justify-between gap-2">
        <h2 className="truncate font-display text-[15px] font-semibold tracking-tight text-ink">{node?.name ?? 'Specimen detail'}</h2>
        {node && meta && (
          <span className={`rounded-full px-2 py-0.5 font-mono text-[9px] font-bold text-white shadow-2xs shrink-0 ${meta.solidBadgeClass}`}>
            {node.rotScore} ROT · {meta.label}
          </span>
        )}
      </div>

      {node && <div className="mt-2.5 flex rounded-xl border border-hairline bg-surface/70 p-0.5" role="tablist"><button type="button" role="tab" aria-selected={tab === 'overview'} onClick={() => setTab('overview')} className={`flex-1 rounded-lg px-3 py-1 text-xs font-medium transition-all ${tab === 'overview' ? 'bg-white text-ink shadow-xs' : 'text-muted hover:text-ink'}`}>Overview</button><button type="button" role="tab" aria-selected={tab === 'source'} onClick={() => setTab('source')} className={`flex-1 rounded-lg px-3 py-1 text-xs font-medium transition-all ${tab === 'source' ? 'bg-white text-ink shadow-xs' : 'text-muted hover:text-ink'}`}>Source Code</button></div>}
    </header>

    {node ? tab === 'overview' ? <>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 pb-28 space-y-3.5">
      {meta && (
        <div className="rounded-xl border border-hairline bg-surface/50 p-2.5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] font-medium tracking-wider text-muted uppercase">Code Rot Index</span>
            <span className={`font-mono text-[11px] font-bold ${meta.textClass}`}>{meta.label}</span>
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className={`font-mono text-2xl font-bold tracking-tight ${meta.textClass}`}>{node.rotScore}</span>
            <span className="font-mono text-xs text-muted">/ 100</span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-hairline">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                meta.tier === 'crimson' ? 'bg-crimson' : meta.tier === 'amber' ? 'bg-amber' : 'bg-emerald'
              }`}
              style={{ width: `${Math.max(4, Math.min(100, node.rotScore))}%` }}
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-4 divide-x divide-hairline rounded-xl border border-hairline bg-surface/30 p-2 text-center">
        <div className="px-1">
          <div className="font-mono text-[9px] text-muted">LINES</div>
          <div className="font-mono text-xs font-semibold text-ink truncate">{node.linesOfCode}</div>
        </div>
        <div className="px-1">
          <div className="font-mono text-[9px] text-muted">IMPORTS</div>
          <div className="font-mono text-xs font-semibold text-ink truncate">{imports.length}</div>
        </div>
        <div className="px-1">
          <div className="font-mono text-[9px] text-muted">CALLERS</div>
          <div className="font-mono text-xs font-semibold text-ink truncate">{importedBy.length}</div>
        </div>
        <div className="px-1">
          <div className="font-mono text-[9px] text-muted">{node.kind === 'preset' ? 'UPDATED' : 'BRANCH'}</div>
          <div className="font-mono text-xs font-semibold text-ink truncate" title={node.kind === 'preset' ? node.lastModified : specimen?.kind === 'ingested' ? specimen.defaultBranch : 'Active'}>
            {node.kind === 'preset' ? node.lastModified : specimen?.kind === 'ingested' ? specimen.defaultBranch : 'Active'}
          </div>
        </div>
      </div>

      <p className="text-[12px] leading-relaxed text-muted">{node.kind === 'ingested' ? node.summary : 'Preset specimen with curated findings and source context.'}</p>
      {node.kind === 'ingested' && node.explainedBy === 'static' && (
        <p className="-mt-1.5 flex items-center gap-1.5 font-mono text-[10px] text-muted">
          <span className="rounded-md border border-hairline bg-surface px-1.5 py-0.5">Static analysis</span>
          <span>{node.featured ? 'No AI explanation was available for this file.' : 'AI explanations cover the key files only.'}</span>
        </p>
      )}

      <section>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5">
            <h3 className="font-display text-[13px] font-semibold text-ink">Forensic Findings</h3>
            <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-surface px-1.5 font-mono text-[9px] font-medium text-muted">{findings.length}</span>
          </div>
          <span className="font-mono text-[10px] text-muted">Click line to jump</span>
        </div>
        <ol className="space-y-2">{findings.map((finding) => {
          const lineLabel = finding.line === null ? null : `L${finding.line}`;
          const message = finding.text.replace(/^Lines?\s+\d+(?:\s*(?:[-–]|to)\s*\d+)?(?::\s*|\s*-\s*|\s+)/i, '');
          const isCritical = finding.kind === 'secret' || finding.kind === 'eval' || finding.kind === 'empty-catch' || finding.kind === 'unsafe-html' || /empty catch|high cyclomatic|eval|unsafe|vulnerability/i.test(finding.text);
          return <li key={finding.text}><button type="button" onClick={() => jumpToFinding(finding)} className="group flex w-full items-start gap-2.5 rounded-xl border border-hairline bg-surface/30 p-2.5 text-left transition-all hover:border-muted/30 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">{lineLabel ? <span className="shrink-0 rounded-md border border-hairline bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink shadow-2xs group-hover:border-ink/30">{lineLabel}</span> : <span className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${isCritical ? 'bg-crimson/10 text-crimson' : 'bg-surface text-muted'}`}>#</span>}<span className="text-[12px] leading-relaxed text-ink group-hover:text-black">{message}</span></button></li>;
        })}</ol>
        {notes.length > 0 && <ul className="mt-2 space-y-1">{notes.map((note) => <li key={note} className="text-[11px] leading-relaxed text-muted">{note}</li>)}</ul>}
      </section>

      <SurgicalPatch
        key={node.path}
        path={node.path}
        code={code}
        findings={node.kind === 'ingested' ? node.findings : undefined}
        importedBy={importedBy.flatMap((edge) => specimen?.nodes.find((candidate) => candidate.id === edge.source)?.path ?? [])}
        dependencies={specimen?.kind === 'ingested' ? specimen.dependencies : []}
        repositoryUrl={specimen?.kind === 'ingested' ? specimen.repositoryUrl : null}
        rotScore={node.rotScore}
        initialPatch={synthesizedPatches[node.path] ?? null}
        onSynthesized={(patch) => onSavePatch(node.path, patch)}
      />

      <section className="rounded-xl border border-hairline bg-surface/30 p-3">
        <h3 className="font-display text-[12px] font-semibold text-ink">Recommended action</h3>
        <p className="mt-1 text-[12px] leading-relaxed text-muted">{node.kind === 'ingested' ? node.recommendation : 'Review the findings and validate the change with a focused regression test.'}</p>
      </section>

      <section>
        <h3 className="font-display text-[12px] font-semibold text-ink mb-2">Dependency graph</h3>
        <div className="space-y-2.5">
          <div>
            <span className="font-mono text-[10px] text-muted uppercase">Depends on ({imports.length})</span>
            <div className="mt-1 flex flex-wrap gap-1">
              {imports.length ? imports.map((edge) => <button key={edge.id} type="button" onClick={() => onSelectNode(edge.target)} className="truncate max-w-full rounded-md border border-hairline bg-surface/70 px-2 py-1 font-mono text-[10px] text-muted transition-colors hover:border-ink/20 hover:bg-white hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">→ {specimen?.nodes.find((candidate) => candidate.id === edge.target)?.name ?? edge.target}</button>) : <p className="text-[11px] text-muted italic">No indexed imports</p>}
            </div>
          </div>
          <div>
            <span className="font-mono text-[10px] text-muted uppercase">Imported by ({importedBy.length})</span>
            <div className="mt-1 flex flex-wrap gap-1">
              {importedBy.length ? importedBy.map((edge) => <button key={edge.id} type="button" onClick={() => onSelectNode(edge.source)} className="truncate max-w-full rounded-md border border-hairline bg-surface/70 px-2 py-1 font-mono text-[10px] text-muted transition-colors hover:border-ink/20 hover:bg-white hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">← {specimen?.nodes.find((candidate) => candidate.id === edge.source)?.name ?? edge.source}</button>) : <p className="text-[11px] text-muted italic">No indexed callers</p>}
            </div>
          </div>
        </div>
      </section>
      </div>
      <div className="shrink-0 border-t border-hairline bg-white/95 p-2.5 backdrop-blur-sm">
        <button type="button" onClick={onBlastRadius} className="w-full rounded-lg bg-ink px-3 py-2 text-[11px] font-medium text-white shadow-xs transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">Analyze downstream blast radius →</button>
      </div>
    </> : <div ref={codeRef} className="min-h-0 flex-1 overflow-hidden p-3"><CodeBlock code={code} title={node.path} highlightRange={highlightRange} className="h-full min-h-0" /></div> : <p className="p-5 text-xs text-muted">Select a file node to inspect it.</p>}
  </aside>;
}
function WorkspaceContent() {
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const [source, setSource] = useState<{ repo: string | null; specimenId: PresetId | null } | null>(null);
  const [specimen, setSpecimen] = useState<Specimen | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [spotlightNodeIds, setSpotlightNodeIds] = useState<string[]>([]);
  const [impactOriginId, setImpactOriginId] = useState<string | null>(null);
  const [isolateHotspots, setIsolateHotspots] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchDebouncing, setIsSearchDebouncing] = useState(false);
  const [minRot, setMinRot] = useState(0);
  const [showComparison, setShowComparison] = useState(false);
  const [currentSnapshot, setCurrentSnapshot] = useState<AuditSnapshot | null>(null);
  const [previousSnapshot, setPreviousSnapshot] = useState<AuditSnapshot | null>(null);
  const [briefOpen, setBriefOpen] = useState(false);
  const briefAudioRef = useRef<HTMLAudioElement | null>(null);
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 20, scale: DEFAULT_SCALE });
  const [graphScope, setGraphScope] = useState<GraphScope>('key');
  const [requestState, setRequestState] = useState<
    { status: 'idle' | 'loading' | 'success'; repository?: string; partial?: boolean; showingSample?: boolean } | IngestErrorState
  >({ status: 'idle' });
  const [retryNonce, setRetryNonce] = useState(0);
  const [synthesizedPatches, setSynthesizedPatches] = useState<Record<string, CachedPatch>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const stored = window.sessionStorage.getItem('necro_synthesized_patches');
      return stored ? (JSON.parse(stored) as Record<string, CachedPatch>) : {};
    } catch {
      return {};
    }
  });

  const handleSavePatch = (path: string, patch: CachedPatch) => {
    setSynthesizedPatches((prev) => {
      const updated = { ...prev, [path]: patch };
      try {
        window.sessionStorage.setItem('necro_synthesized_patches', JSON.stringify(updated));
      } catch {
        // ignore storage quota issues
      }
      return updated;
    });
  };

  const activeControllerRef = useRef<AbortController | null>(null);
  const lifecycleHeadingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const params = new URLSearchParams(queryString);
    const repo = params.get('repo')?.trim() || null;
    const requestedSpecimen = params.get('specimen');
    const specimenId = isPresetId(requestedSpecimen) ? requestedSpecimen : null;
    const nextSpecimen = specimenId ? getPresetSpecimen(specimenId) : null;
    const controller = new AbortController();
    activeControllerRef.current?.abort();
    activeControllerRef.current = controller;
    const normalizedRepository = repo && /^[a-z][a-z\d+.-]*:\/\//i.test(repo) ? repo : repo ? `https://${repo}` : null;

    // URL search parameters are browser state; resolve them after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSource({ repo, specimenId });
    setSelectedNodeId(null);
    setSpotlightNodeIds([]);
    setImpactOriginId(null);
    setIsolateHotspots(false);
    setGraphScope('key');
    setCamera({ x: 0, y: 20, scale: DEFAULT_SCALE });
    if (specimenId || !normalizedRepository) {
      setSpecimen(nextSpecimen);
      setCurrentSnapshot(nextSpecimen ? snapshotFromSpecimen(nextSpecimen) : null);
      setPreviousSnapshot(null);
      setShowComparison(false);
      setRequestState({ status: specimenId ? 'success' : 'idle' });
      return () => controller.abort();
    }

    const showAnalysis = (analysis: RepoAnalysis, isFreshIngest: boolean) => {
      const analyzed = convertRepoAnalysis(analysis);
      setSpecimen(analyzed);
      setCamera(initialGraphCamera(buildDisplaySpecimen(analyzed, 'key', []).nodes, canvasViewport()));
      // Jangan buka Autopsy Report otomatis setelah analyze. Inspector muncul setelah node diklik.
      setSelectedNodeId(null);
      setRequestState({ status: 'success', repository: analysis.title });
      const snapshot = snapshotFromSpecimen(analyzed);
      setCurrentSnapshot(snapshot);
      try {
        const existing = readAuditHistory(localStorage.getItem(AUDIT_HISTORY_STORAGE_KEY));
        const { history, previous } = recordAuditSnapshot(existing, snapshot, { isFreshIngest });
        localStorage.setItem(AUDIT_HISTORY_STORAGE_KEY, JSON.stringify(history));
        setPreviousSnapshot(previous);
      } catch {
        setPreviousSnapshot(null);
      }
    };

    // The landing page already analyzed this repository and left the result in sessionStorage.
    let stored: string | null = null;
    try { stored = window.sessionStorage.getItem(ACTIVE_REPO_STORAGE_KEY); } catch { /* storage unavailable */ }
    const cached = readActiveRepo(stored, repo ?? '');
    if (cached) {
      showAnalysis(cached, false);
      return () => controller.abort();
    }

    setSpecimen(null);
    setRequestState({ status: 'loading', repository: repo ?? normalizedRepository });
    void (async () => {
      try {
        const response = await fetch('/api/ingest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ repoUrl: repo }),
          signal: controller.signal,
        });
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          if (!controller.signal.aborted) setRequestState(createIngestErrorState(undefined, repo ?? undefined));
          return;
        }
        if (controller.signal.aborted) return;
        if (!response.ok || !isRepoAnalysis(payload)) {
          const error = (payload as ApiResponse<null> | null)?.error;
          setRequestState(createIngestErrorState(response.ok ? undefined : error?.code, repo ?? undefined, error?.details));
          return;
        }
        showAnalysis(payload, true);
      } catch {
        if (!controller.signal.aborted) setRequestState(createIngestErrorState('NETWORK_ERROR', repo ?? undefined));
      }
    })();
    return () => {
      controller.abort();
      if (activeControllerRef.current === controller) activeControllerRef.current = null;
    };
  }, [queryString, retryNonce]);

  useEffect(() => {
    lifecycleHeadingRef.current?.focus();
  }, [requestState.status, specimen]);

  const choosePreset = (id: PresetId) => {
    activeControllerRef.current?.abort();
    const next = getPresetSpecimen(id);
    setSpecimen(next);
    setCurrentSnapshot(snapshotFromSpecimen(next));
    setPreviousSnapshot(null);
    setShowComparison(false);
    setSource({ repo: null, specimenId: id });
    setSelectedNodeId(null);
    setRequestState({ status: 'success', showingSample: true });
  };

  const cancelIngest = () => {
    activeControllerRef.current?.abort();
    setSpecimen(null);
    setSource({ repo: null, specimenId: null });
    setRequestState({ status: 'idle' });
  };

  const retryIngest = () => setRetryNonce((value) => value + 1);




  useEffect(() => () => window.speechSynthesis.cancel(), []);

  useEffect(() => {
    const nextQuery = searchInput.trim();
    setIsSearchDebouncing(nextQuery !== searchQuery);
    const timer = window.setTimeout(() => {
      setSearchQuery(nextQuery);
      setIsSearchDebouncing(false);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, searchQuery]);

  const selectNode = useCallback((nodeId: string | null) => {
    if (nodeId === null) {
      setSpotlightNodeIds([]);
      setImpactOriginId(null);
      setSelectedNodeId(null);
      return;
    }
    if ((specimen?.nodes ?? []).some((node) => node.id === nodeId)) {
      setSpotlightNodeIds([]);
      setImpactOriginId(null);
      setSelectedNodeId(nodeId);
    }
  }, [specimen]);

  const visibleNodeIds = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return new Set((specimen?.nodes ?? []).filter((node) =>
      (!query || `${node.name} ${node.path}`.toLowerCase().includes(query)) && node.rotScore >= minRot,
    ).map((node) => node.id));
  }, [specimen, searchQuery, minRot]);

  // Search covers every analyzed file; hits outside the key files are revealed on the canvas.
  const keyIds = useMemo(() => (specimen ? keyFileIds(specimen) : new Set<string>()), [specimen]);
  const hiddenMatches = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query || !specimen || graphScope === 'all') return [];
    return specimen.nodes.filter((node) => !keyIds.has(node.id) && `${node.name} ${node.path}`.toLowerCase().includes(query)).map((node) => node.id);
  }, [specimen, searchQuery, graphScope, keyIds]);
  const revealIds = (selected: string | null, origin: string | null, spotlight: readonly string[]) =>
    [selected, origin, ...spotlight, ...hiddenMatches.slice(0, MAX_REVEALED)].filter((id): id is string => Boolean(id));
  const revealKey = [...new Set(revealIds(selectedNodeId, impactOriginId, spotlightNodeIds))].sort().join('\n');
  const displaySpecimen = useMemo(
    () => (specimen ? buildDisplaySpecimen(specimen, graphScope, revealKey ? revealKey.split('\n') : []) : null),
    [specimen, graphScope, revealKey],
  );
  const hiddenCount = specimen ? hiddenFileCount(specimen) : 0;
  const revealedCount = displaySpecimen && specimen && graphScope === 'key' ? displaySpecimen.nodes.length - keyIds.size : 0;

  const fitView = () => setCamera(fitCamera(displaySpecimen?.nodes ?? [], canvasViewport()));
  const switchScope = (next: GraphScope) => {
    if (!specimen || next === graphScope) return;
    setGraphScope(next);
    setCamera(fitCamera(buildDisplaySpecimen(specimen, next, revealIds(selectedNodeId, impactOriginId, spotlightNodeIds)).nodes, canvasViewport()));
  };

  const exportReport = (format: 'json' | 'md' | 'pdf') => {
    if (!specimen) return;
    const report = buildAutopsyReport(specimen);
    if (format === 'pdf') {
      printHtml(reportToHtml(report), reportFileName(report, 'pdf').replace(/\.pdf$/, ''));
      toast.add({ type: 'success', title: 'PDF report ready', description: 'Choose "Save as PDF" in the print dialog.' });
      return;
    }
    const blob = new Blob([format === 'json' ? reportToJson(report) : reportToMarkdown(report)], { type: format === 'json' ? 'application/json' : 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = reportFileName(report, format); link.click(); URL.revokeObjectURL(url);
    toast.add({
      type: 'success',
      title: 'Report exported',
      description: `Downloaded ${format.toUpperCase()} autopsy report.`,
    });
  };

  const auditComparison = useMemo(
    () => (previousSnapshot && currentSnapshot ? compareAudits(previousSnapshot, currentSnapshot) : null),
    [previousSnapshot, currentSnapshot],
  );

  const reanalyzeRepo = () => {
    try { window.sessionStorage.removeItem(ACTIVE_REPO_STORAGE_KEY); } catch { /* storage unavailable */ }
    setShowComparison(false);
    setRetryNonce((value) => value + 1);
  };

  const focusComparedFile = (path: string) => {
    setShowComparison(false);
    if (!specimen) return;
    const node = specimen.nodes.find((candidate) => candidate.path === path);
    if (!node) return;
    setSpotlightNodeIds([]);
    setImpactOriginId(null);
    setSelectedNodeId(node.id);
    const view = buildDisplaySpecimen(specimen, graphScope, revealIds(node.id, null, []));
    const target = view.nodes.filter((candidate) => candidate.id === node.id);
    if (target.length > 0) setCamera(fitFocusCamera(view.nodes, target, canvasViewport()));
  };
  const analyzeBlastRadius = () => {
    if (!specimen || !selectedNodeId) return;
    const currentNode = specimen.nodes.find((candidate) => candidate.id === selectedNodeId);
    const ids = new Set<string>([selectedNodeId]);
    let changed = true;
    while (changed) { changed = false; specimen.edges.forEach((edge) => { if (ids.has(edge.source) && !ids.has(edge.target)) { ids.add(edge.target); changed = true; } }); }
    setSpotlightNodeIds([...ids]);
    setImpactOriginId(selectedNodeId);

    const downstreamCount = ids.size - 1;
    const outsideKey = graphScope === 'key' ? [...ids].filter((id) => !keyIds.has(id) && id !== selectedNodeId).length : 0;
    if (downstreamCount === 0) {
      toast.add({
        type: 'info',
        title: 'No downstream blast radius',
        description: `"${currentNode?.name ?? 'This file'}" has no downstream consumers. Changes here will not cascade to other indexed files.`,
      });
    } else {
      const view = buildDisplaySpecimen(specimen, graphScope, revealIds(selectedNodeId, selectedNodeId, [...ids]));
      setCamera(fitFocusCamera(view.nodes, view.nodes.filter((node) => ids.has(node.id)), canvasViewport()));
      toast.add({
        type: 'success',
        title: 'Blast radius mapped',
        description: `Identified ${downstreamCount} downstream ${downstreamCount === 1 ? 'file' : 'files'} in the dependency blast radius.${outsideKey ? ` ${outsideKey} of them ${outsideKey === 1 ? 'is' : 'are'} outside the key files and ${outsideKey === 1 ? 'was' : 'were'} added to the graph.` : ''}`,
      });
    }
  };

  const animateCamera = (next: { x: number; y: number; scale: number }) => setCamera(next);

  const briefNodes = [...(specimen?.nodes ?? [])].sort((a, b) => b.rotScore - a.rotScore).slice(0, 3);
  const briefRotLabel = specimen?.kind === 'ingested'
    ? `${specimen.overallRot} out of 100`
    : specimen
      ? specimen.summary.replace(/\s*infected\s*$/i, '')
      : '';
  const briefText = specimen ? `${specimen.title} has ${specimen.nodes.length} analyzed files with an overall rot score of ${briefRotLabel}. The top priorities are ${briefNodes.map((node) => node.name).join(', ')}.` : '';
  const speakBrief = async () => {
    window.speechSynthesis?.cancel();
    briefAudioRef.current?.pause();
    try {
      const response = await fetch('/api/speech', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: briefText }) });
      const audioBase64 = response.ok ? ((await response.json()) as { data?: { audioBase64?: string | null } }).data?.audioBase64 : null;
      if (audioBase64) {
        briefAudioRef.current = new Audio(`data:audio/mp3;base64,${audioBase64}`);
        await briefAudioRef.current.play();
        return;
      }
    } catch { /* fall back to the browser voice */ }
    if (!('speechSynthesis' in window)) return;
    const utterance = new SpeechSynthesisUtterance(briefText);
    utterance.rate = 1.02;
    window.speechSynthesis.speak(utterance);
  };

  const handleSpotlight = ({ nodeIds, selectedNodeId: responseSelection }: SpotlightState) => {
    const origin = responseSelection ?? selectedNodeId;
    setSpotlightNodeIds(nodeIds);
    setImpactOriginId(origin);
    if (responseSelection) setSelectedNodeId(responseSelection);
    if (!specimen) return;
    // Spotlit files outside the key view are revealed, so lay out what will be drawn before aiming.
    const view = buildDisplaySpecimen(specimen, graphScope, revealIds(origin, origin, nodeIds));
    const focus = view.nodes.filter((node) => nodeIds.includes(node.id));
    if (focus.length === 0) return;
    setCamera(fitFocusCamera(view.nodes, focus, canvasViewport()));
  };

  const title = specimen?.title ?? source?.repo ?? 'Necro-Docs workspace';
  const summary = specimen?.summary;

  return (
    <main className="relative flex h-screen w-screen flex-col overflow-hidden bg-canvas font-sans text-ink">
      <h1 ref={lifecycleHeadingRef} tabIndex={-1} className="sr-only">Necro-Docs workspace</h1>
      <header className="z-20 flex h-13 shrink-0 items-center justify-between border-b border-hairline bg-white/95 px-4 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-3">
          <Link href="/" className="flex shrink-0 items-center gap-1 rounded-lg border border-hairline px-2 py-1 text-xs font-medium text-muted transition hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">
            <ChevronLeft size={14} aria-hidden="true" />
            <span>Back</span>
          </Link>
          <span aria-hidden="true" className="h-4 w-px bg-hairline" />
          <span className="truncate font-mono text-[13px] font-semibold text-ink" title={title}>{title}</span>
          {summary && <span className="hidden font-mono text-[10px] text-muted rounded-full bg-surface px-2.5 py-0.5 sm:inline">{summary}</span>}
          {requestState.status === 'success' && requestState.showingSample && <span className="hidden font-mono text-[10px] text-amber rounded-full bg-amber/10 px-2.5 py-0.5 sm:inline">Sample Data</span>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {specimen && (
            <button
              type="button"
              onClick={() => setShowComparison((open) => !open)}
              className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent ${
                showComparison ? 'border-ink bg-ink text-white shadow-xs' : 'border-hairline bg-white text-ink shadow-2xs hover:bg-surface'
              }`}
              title={auditComparison ? 'Compare current audit with previous snapshot' : 'View baseline snapshot and audit comparison'}
            >
              <GitCompare size={13} className={showComparison ? 'text-white' : 'text-muted'} />
              <span className="hidden sm:inline">Compare</span>
              {auditComparison && (
                <span
                  className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] font-semibold ${
                    showComparison
                      ? 'bg-white/20 text-white'
                      : auditComparison.overallRot.delta < 0
                        ? 'bg-emerald/10 text-emerald'
                        : auditComparison.overallRot.delta > 0
                          ? 'bg-crimson/10 text-crimson'
                          : 'bg-surface text-muted'
                  }`}
                >
                  {auditComparison.overallRot.delta === 0
                    ? '0'
                    : `${auditComparison.overallRot.delta > 0 ? '+' : '−'}${Math.abs(auditComparison.overallRot.delta)}`}
                </span>
              )}
            </button>
          )}
          {specimen && (
            <button
              type="button"
              onClick={() => setBriefOpen(true)}
              className="flex items-center gap-1.5 rounded-xl border border-hairline bg-white px-2.5 py-1.5 text-xs font-medium text-ink shadow-2xs transition hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent sm:px-3"
              aria-label="Open repository brief"
              title="Open repository brief"
            >
              <FileText size={13} className="text-muted" />
              <span className="hidden sm:inline">Repo Brief</span>
            </button>
          )}
          {specimen && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Export report"
                  title="Export report"
                  className="flex items-center gap-1.5 rounded-xl border border-hairline bg-white px-2.5 py-1.5 text-xs font-medium text-ink shadow-2xs transition hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent sm:px-3"
                >
                  <Download size={13} className="text-muted" />
                  <span className="hidden sm:inline">Export</span>
                  <ChevronDown size={12} className="text-muted" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52 rounded-xl p-1 shadow-lg border-hairline bg-white">
                <DropdownMenuItem onClick={() => exportReport('pdf')} className="cursor-pointer gap-2 rounded-lg px-2.5 py-2 text-xs text-ink hover:bg-surface">
                  <FileDown size={14} className="text-muted" />
                  <div className="flex flex-col">
                    <span className="font-medium">PDF Report</span>
                    <span className="text-[10px] text-muted">Printable autopsy (.pdf)</span>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => exportReport('md')} className="cursor-pointer gap-2 rounded-lg px-2.5 py-2 text-xs text-ink hover:bg-surface">
                  <FileText size={14} className="text-muted" />
                  <div className="flex flex-col">
                    <span className="font-medium">Markdown Report</span>
                    <span className="text-[10px] text-muted">Executive autopsy (.md)</span>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => exportReport('json')} className="cursor-pointer gap-2 rounded-lg px-2.5 py-2 text-xs text-ink hover:bg-surface">
                  <Code size={14} className="text-muted" />
                  <div className="flex flex-col">
                    <span className="font-medium">JSON Graph Data</span>
                    <span className="text-[10px] text-muted">Machine-readable report (.json)</span>
                  </div>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>

      {specimen && <div className="absolute left-1/2 top-16 z-30 flex -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-hairline bg-white/95 px-3 py-1.5 shadow-[0_12px_32px_-4px_rgba(17,17,19,0.10)] backdrop-blur-md transition-all duration-200 max-w-[95vw]">
        <div className="relative w-40 sm:w-56">
          <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <Input
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search files..."
            aria-label="Search files"
            className="h-8 rounded-xl border-hairline bg-surface/50 pl-8 pr-8 text-xs placeholder:text-muted/60 focus-visible:ring-1 focus-visible:ring-ink"
          />
          {isSearchDebouncing && <span className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 animate-spin rounded-full border border-hairline border-t-muted" aria-label="Searching" />}
        </div>
        <span aria-hidden="true" className="h-4 w-px bg-hairline" />
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-pressed={isolateHotspots}
            title="Focus files with rot score ≥ 70"
            onClick={() => setIsolateHotspots((value) => !value)}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent ${
              isolateHotspots ? 'bg-crimson text-white shadow-2xs' : 'border border-hairline bg-white text-ink hover:bg-surface'
            }`}
          >
            <Flame size={13} className={isolateHotspots ? 'text-white' : 'text-crimson'} />
            <span className="hidden sm:inline">Hotspots</span>
          </button>
          <label className="hidden md:flex items-center gap-1.5 font-mono text-[10px] text-muted">
            <span>Min:</span>
            <input
              type="range"
              min="0"
              max="100"
              value={minRot}
              onChange={(event) => setMinRot(Number(event.target.value))}
              className="h-1.5 w-16 cursor-pointer appearance-none rounded-full bg-hairline accent-ink"
            />
            <span className="w-4 font-semibold text-ink">{minRot}</span>
          </label>
        </div>
        <span aria-hidden="true" className="hidden lg:block h-4 w-px bg-hairline shrink-0" />
        <div className="hidden lg:flex shrink-0 items-center gap-3 font-mono text-[11px] text-muted whitespace-nowrap select-none">
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap"><span className="h-2 w-2 shrink-0 rounded-full bg-emerald" />&lt;40</span>
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap"><span className="h-2 w-2 shrink-0 rounded-full bg-amber" />40–69</span>
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap"><span className="h-2 w-2 shrink-0 rounded-full bg-crimson" />≥70</span>
        </div>
        <span aria-hidden="true" className="h-4 w-px bg-hairline" />
        <div className="flex items-center rounded-xl border border-hairline bg-surface/40 p-0.5">
          <button
            type="button"
            onClick={() => animateCamera({ ...camera, scale: Math.max(MIN_SCALE, Math.round((camera.scale - 0.1) * 100) / 100) })}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition hover:bg-white hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink"
            aria-label="Zoom out"
            title="Zoom out"
          >
            <ZoomOut size={13} />
          </button>
          <span className="min-w-9 text-center font-mono text-[10px] font-semibold text-muted select-none">
            {Math.round(camera.scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => animateCamera({ ...camera, scale: Math.min(1.5, camera.scale + 0.1) })}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition hover:bg-white hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink"
            aria-label="Zoom in"
            title="Zoom in"
          >
            <ZoomIn size={13} />
          </button>
          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-hairline" />
          <button
            type="button"
            onClick={fitView}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition hover:bg-white hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink"
            aria-label="Fit graph"
            title="Fit every drawn file on screen"
          >
            <Maximize2 size={13} />
          </button>
        </div>
      </div>}
      {briefOpen && specimen && (
        <div role="dialog" aria-modal="true" aria-labelledby="repo-brief-title" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/25 p-4 backdrop-blur-[2px] sm:p-6" onClick={() => setBriefOpen(false)}>
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-hairline bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-4 border-b border-hairline px-5 py-4">
              <div className="min-w-0">
                <p className="font-mono text-[10px] font-medium tracking-wider text-muted">EXECUTIVE REPO BRIEFING</p>
                <h2 id="repo-brief-title" className="mt-1 truncate font-display text-lg font-medium text-ink">{specimen.title}</h2>
              </div>
              <button type="button" onClick={() => setBriefOpen(false)} aria-label="Close briefing" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-hairline text-muted transition hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent"><X size={15} /></button>
            </div>
            <div className="px-5 py-4">
              <p className="text-sm leading-relaxed text-muted">{briefText}</p>
              <h3 className="mt-5 font-display text-xs font-semibold text-ink">Top refactoring priorities</h3>
              <ol className="mt-2 space-y-2">
                {briefNodes.map((node, index) => {
                  const scoreMeta = rotScoreMeta(node.rotScore);
                  return (
                    <li key={node.id}>
                      <button
                        type="button"
                        onClick={() => { setBriefOpen(false); focusComparedFile(node.path); }}
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-hairline bg-surface/60 px-3 py-2.5 text-left text-xs transition hover:border-ink/25 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent"
                      >
                        <span className="truncate font-medium text-ink"><b className="mr-2 font-mono text-muted">0{index + 1}</b>{node.name}</span>
                        <span className={`shrink-0 font-mono text-xs font-semibold ${scoreMeta.textClass}`}>{node.rotScore} / 100</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline bg-surface/50 px-5 py-3">
              <button type="button" onClick={speakBrief} className="inline-flex items-center gap-2 rounded-xl bg-ink px-3.5 py-2 text-xs font-medium text-white transition hover:bg-ink/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">
                <Volume2 size={14} />Listen to 15s Brief
              </button>
              <button type="button" onClick={() => { setBriefOpen(false); exportReport('pdf'); }} className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-white px-3 py-2 text-xs font-medium text-ink transition hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">
                <FileDown size={13} className="text-muted" />Download full PDF
              </button>
            </div>
          </div>
        </div>
      )}
      {showComparison && currentSnapshot && (
        <AuditComparePanel
          current={currentSnapshot}
          comparison={auditComparison}
          canReanalyze={specimen?.kind === 'ingested'}
          onReanalyze={reanalyzeRepo}
          onSelectFile={focusComparedFile}
          onClose={() => setShowComparison(false)}
        />
      )}

      {requestState.status === 'loading' && (
        <div className="border-b border-hairline bg-surface px-5 py-4">
          <IngestProgress repository={requestState.repository} onCancel={cancelIngest}>
            <SampleLinks onChoose={choosePreset} />
          </IngestProgress>
        </div>
      )}
      {requestState.status === 'error' && (
        <div className="border-b border-hairline bg-surface px-5 py-4">
          <div role="alert" className="mx-auto max-w-xl rounded-2xl border border-crimson/30 bg-white p-4 text-xs shadow-sm">
            <div className="flex items-start gap-3">
              <span aria-hidden="true" className="mt-1 h-2 w-2 shrink-0 rounded-full bg-crimson" />
              <div className="min-w-0 flex-1">
                <p className="font-display text-sm font-medium text-ink">{requestState.title ?? 'Analysis failed'}</p>
                <p className="mt-1 text-muted">{requestState.message}</p>
                {requestState.repository && <p className="mt-1 truncate font-mono text-[11px] text-ink">{requestState.repository}</p>}
                {requestState.hint && <p className="mt-2 leading-relaxed text-muted">{requestState.hint}</p>}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button type="button" onClick={retryIngest} className="rounded-full bg-ink px-3 py-1.5 font-medium text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">Try again</button>
                  {requestState.connectGithub && <a href="/api/auth/github/install" className="rounded-full border border-ink px-3 py-1.5 font-medium text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">Connect GitHub App</a>}
                  <Link href="/" className="rounded-full border border-hairline px-3 py-1.5 text-ink hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skyAccent">Analyze another repository</Link>
                  {requestState.code && <span className="ml-auto font-mono text-[10px] text-muted">{requestState.code}</span>}
                </div>
              </div>
            </div>
            <div className="mt-3 border-t border-hairline pt-3 text-muted"><SampleLinks onChoose={choosePreset} /></div>
          </div>
        </div>
      )}

      {source?.repo || specimen ? (
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <div className="relative flex min-w-0 flex-1 flex-col">
            <GraphViewport
              specimen={displaySpecimen}
              resetKey={`${specimen?.title ?? ''}:${graphScope}`}
              selectedNodeId={selectedNodeId}
              impactOriginId={impactOriginId}
              spotlightNodeIds={spotlightNodeIds}
              camera={camera}
              visibleNodeIds={visibleNodeIds}
              onCameraChange={setCamera}
              onSelectNode={selectNode}
              isolateHotspots={isolateHotspots}
              synthesizedPatches={synthesizedPatches}
            />
            {specimen && <SeanceConsole specimen={specimen} selectedNodeId={selectedNodeId} onSpotlight={handleSpotlight} />}
            {specimen?.kind === 'ingested' && (hiddenCount > 0 || specimen.coverage) && (
              <GraphScopeBar
                scope={graphScope}
                keyCount={keyIds.size}
                totalCount={specimen.nodes.length}
                hiddenCount={hiddenCount}
                revealedCount={revealedCount}
                searchHits={hiddenMatches.length}
                coverage={specimen.coverage}
                onScopeChange={switchScope}
                onFit={fitView}
              />
            )}
          </div>
          {selectedNodeId && (
            <DetailPanel
              specimen={specimen}
              selectedNodeId={selectedNodeId}
              onBlastRadius={analyzeBlastRadius}
              onSelectNode={selectNode}
              onClose={() => setSelectedNodeId(null)}
              synthesizedPatches={synthesizedPatches}
              onSavePatch={handleSavePatch}
            />
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto"><PresetChoices /></div>
      )}
    </main>
  );
}

/** Prints standalone HTML through a hidden iframe so the browser can save it as PDF. */
function printHtml(html: string, title: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  frame.onload = () => {
    const win = frame.contentWindow;
    if (!win) return;
    // Browsers name the saved PDF after the top document's title.
    const previousTitle = document.title;
    document.title = title;
    const cleanup = () => { document.title = previousTitle; frame.remove(); };
    win.addEventListener('afterprint', cleanup, { once: true });
    win.focus();
    win.print();
    setTimeout(cleanup, 60_000);
  };
  frame.srcdoc = html;
  document.body.appendChild(frame);
}

export default function WorkspacePage() {
  return (
    <Suspense fallback={<main className="flex h-screen w-screen items-center justify-center bg-canvas font-mono text-xs text-muted">Loading workspace…</main>}>
      <WorkspaceContent />
    </Suspense>
  );
}




