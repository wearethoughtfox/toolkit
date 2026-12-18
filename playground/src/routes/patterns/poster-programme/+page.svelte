<script>
  import '@thoughtfox/toolkit/layout/compositions/bill.css';
  import { Reel, Stack, Wrapper } from '@thoughtfox/toolkit/layout';

  const shows = [
    { name: 'Soft Circuit', date: '04', time: '19:30' },
    { name: 'Low Tide', date: '11', time: '20:00' },
    { name: 'Parallel Lines', date: '18', time: '19:00' },
    { name: 'Night Shift', date: '25', time: '21:00' }
  ];

  let track = $state();
  let width = $state(0);
  let left = $state(0);
  let total = $state(0);

  $effect(() => {
    if (width) measure();
  });

  function measure() {
    left = track.scrollLeft;
    total = track.scrollWidth;
  }

  function move(direction) {
    const [first, second] = track.querySelectorAll('.bill-poster');
    if (!second) return;
    track.scrollBy({ left: direction * (second.offsetLeft - first.offsetLeft) });
  }
</script>

<svelte:head>
  <title>Poster programme | Playground patterns</title>
</svelte:head>

{#snippet print(index)}
  <svg viewBox="-110 -100 220 200" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">
    {#each Array(24) as _, i}
      <ellipse cx={index * 5} rx={90 - index * 5} ry={12 + index * 8}
        transform={`rotate(${i * (index + 5)})`} />
    {/each}
  </svg>
{/snippet}

<div class="programme" data-scheme="inverse" id="signal">
  <Wrapper>
    <div class="bill">
      <Stack space="var(--space-2xl)">
        <header>
          <div class="bill-heading">
            <a href="/patterns">All patterns</a>
            <a href="#shows">What’s on ↓</a>
          </div>
          <h1 class="bill-title">Signal</h1>
          <div class="imprint">
            <em>Radio Club</em>
            {@render print(0)}
            <span>Manchester<br />June 2027</span>
          </div>
        </header>

        <section>
          <div class="bill-heading">
            <h2>Latest</h2>
            <a href="#shows">Full line-up</a>
          </div>
          <div class="bill-pair">
            <article>
              <time datetime="2027-05-29">29 May 2027</time>
              <h3>Soft Circuit open the season with a live tape set</h3>
            </article>
            <article>
              <time datetime="2027-05-21">21 May 2027</time>
              <h3>Four Fridays of sound in the old print works</h3>
            </article>
          </div>
        </section>

        <section id="shows" aria-labelledby="lineup">
          <div class="bill-heading">
            <h2 id="lineup">Next up</h2>
            <div>
              <button aria-label="Previous show" disabled={left < 1} onclick={() => move(-1)}>←</button>
              <button aria-label="Next show" disabled={left + width >= total - 1} onclick={() => move(1)}>→</button>
            </div>
          </div>
          <div class="track" bind:this={track} bind:clientWidth={width} onscroll={measure}
            tabindex="0" role="region" aria-label="June shows">
            <Reel itemWidth="var(--poster-width)" gap="var(--bill-gap)">
              {#each shows as show, index}
                <article class="bill-poster">
                  <time datetime={`2027-06-${show.date}T${show.time}`}>{show.date} Jun / {show.time}</time>
                  {@render print(index + 1)}
                  <h3>{show.name}</h3>
                </article>
              {/each}
            </Reel>
          </div>
        </section>
      </Stack>
    </div>
  </Wrapper>
</div>

<style>
  .programme {
    background: var(--surface);
    color: var(--text);
    padding-block: var(--space-m) var(--space-2xl);
    --bill-ink: #ff5036;
    --bill-size: 26cqi;
    --bill-frame: max(5px, 1cqi);
  }

  .bill-title {
    font-weight: 1000;
    text-align: center;
    transform: scaleX(1.04);
  }

  .imprint {
    display: grid;
    margin-top: 2cqi;
    grid-template-columns: 1fr 32% 1fr;
    color: var(--bill-ink);
  }

  em {
    font: italic 6cqi/1 Georgia, serif;
    letter-spacing: -0.06em;
    transform: rotate(-8deg);
    transform-origin: top left;
  }

  span, time, a {
    font: var(--type-small-size)/1.25 monospace;
  }

  span {
    align-self: end;
    text-align: right;
    text-transform: uppercase;
    font-size: clamp(0.75rem, 2cqi, 1.5rem);
  }

  svg { width: 100%; }

  .bill-heading a, button {
    display: inline-grid;
    place-items: center;
    background: transparent;
    color: inherit;
    border: 1px solid;
    border-radius: var(--radius-l);
    padding-inline: var(--space-s);
    min-height: 2.75rem;
    text-decoration: none;
    cursor: pointer;
  }

  button { font-size: 1.5rem; }
  button:disabled { opacity: 0.45; cursor: default; }
  .bill-heading :is(a, button:enabled):is(:hover, :focus-visible) {
    background: var(--text);
    color: var(--surface);
  }

  h2, h3 {
    font-size: clamp(1.6rem, 4.2cqi, 4rem);
    line-height: 1;
    font-weight: 500;
    letter-spacing: -0.04em;
    text-transform: uppercase;
  }

  time {
    display: block;
    text-transform: uppercase;
    color: var(--bill-ink);
    margin-block: var(--space-s);
  }

  .track {
    margin-top: var(--space-s);
    overflow-x: auto;
    scroll-snap-type: x mandatory;
    --poster-width: calc((100% - var(--bill-gap)) / 2);
  }

  .track :global(.reel) { overflow: visible; }
  @container (width < 42rem) {
    .track { --poster-width: 90%; }
  }
  @media (prefers-reduced-motion: no-preference) {
    .track { scroll-behavior: smooth; }
  }

  .bill-poster {
    min-width: 0;
    text-align: center;
    padding: 0 var(--space-xs) var(--space-m);
  }
  .bill-poster svg { width: 75%; margin: auto auto var(--space-s); }
  .bill-poster:nth-child(even) { background: var(--bill-ink); color: var(--surface); }
  .bill-poster :is(time, h3) { color: inherit; }
</style>
