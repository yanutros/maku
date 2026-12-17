<script lang="ts">
  // Courbes du tableau de bord : débit, processeur, mémoire. Les valeurs à l'instant pointé s'affichent au survol.
  type Series = { label: string; color: string };
  let {
    points,
    series,
    max,
    label,
    format,
    time,
    note,
  }: {
    points: { at: number; values: number[] }[];
    series: Series[];
    max: number;
    label: string;
    format: (v: number) => string;
    time: (at: number) => string;
    note: string;
  } = $props();

  let width = $state(800);
  let hover = $state<number | null>(null);
  const H = 220;
  const PAD = { left: 56, right: 12, top: 12, bottom: 28 };
  const inner = $derived(width - PAD.left - PAD.right);

  const x = (i: number) => PAD.left + (points.length > 1 ? (i / (points.length - 1)) * inner : inner / 2);
  const y = (v: number) => PAD.top + (1 - v / max) * (H - PAD.top - PAD.bottom);
  const line = (s: number) => points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.values[s]).toFixed(1)}`).join("");
  const marks = $derived([...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])]);
  // Un relevé plus court que le précédent : le point survolé peut ne plus exister.
  const at = $derived(hover === null ? null : (points[hover] ?? null));

  function move(e: PointerEvent) {
    const px = e.clientX - (e.currentTarget as SVGElement).getBoundingClientRect().left;
    hover = Math.max(0, Math.min(points.length - 1, Math.round(((px - PAD.left) / inner) * (points.length - 1))));
  }
</script>

<div class="chart" bind:clientWidth={width}>
  <svg {width} height={H} onpointermove={move} onpointerleave={() => (hover = null)} role="img" aria-label={label}>
    {#each [0, 0.25, 0.5, 0.75, 1] as f (f)}
      <line class="grid" x1={PAD.left} x2={width - PAD.right} y1={y(max * f)} y2={y(max * f)} />
      <text class="axis" x={PAD.left - 8} y={y(max * f) + 4} text-anchor="end">{format(max * f)}</text>
    {/each}
    {#each marks as i (i)}
      <text class="axis" x={x(i)} y={H - 8} text-anchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}>{time(points[i].at)}</text>
    {/each}
    {#each series as s, i (s.label)}<path d={line(i)} stroke={s.color} />{/each}
    {#if at}
      <line class="cross" x1={x(hover!)} x2={x(hover!)} y1={PAD.top} y2={H - PAD.bottom} />
      {#each series as s, i (s.label)}<circle cx={x(hover!)} cy={y(at.values[i])} r="4" fill={s.color} />{/each}
    {/if}
  </svg>
  {#if at}
    <div class="tip" style:left="{Math.min(x(hover!) + 12, width - 190)}px">
      <strong>{time(at.at)}</strong>
      {#each series as s, i (s.label)}<span><i style:background={s.color}></i>{s.label} <b>{format(at.values[i])}</b></span>{/each}
    </div>
  {/if}
</div>
<div class="legend">
  {#each series as s (s.label)}<span><i style:background={s.color}></i>{s.label}</span>{/each}
  <span class="muted right">{note}</span>
</div>

<style>
  .chart {
    position: relative;
    padding: 6px 0;
    border-radius: 14px;
    background: #ffffff08;
  }

  svg {
    display: block;
  }

  .grid {
    stroke: #ffffff14;
    stroke-width: 1;
  }

  .axis {
    fill: var(--text-faint);
    font-size: 11px;
  }

  path {
    fill: none;
    stroke-width: 2;
    stroke-linejoin: round;
    stroke-linecap: round;
  }

  .cross {
    stroke: #ffffff40;
    stroke-width: 1;
  }

  circle {
    stroke: var(--bg);
    stroke-width: 2;
  }

  .tip {
    position: absolute;
    top: 12px;
    display: grid;
    gap: 4px;
    min-width: 170px;
    padding: 10px 12px;
    border: 1px solid #ffffff1a;
    border-radius: 10px;
    background: color-mix(in srgb, var(--bg-elev) 95%, transparent);
    box-shadow: 0 10px 30px #000a;
    font-size: 12px;
    pointer-events: none;
  }

  .tip span,
  .legend span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .tip b {
    margin-left: auto;
    padding-left: 10px;
  }

  i {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }

  .legend {
    display: flex;
    flex-wrap: wrap;
    align-self: start;
    gap: 8px 18px;
    margin-top: 10px;
    font-size: 12px;
  }

  .legend .right {
    margin-left: auto;
  }
</style>
