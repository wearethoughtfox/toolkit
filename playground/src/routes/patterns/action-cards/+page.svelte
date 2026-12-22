<script>
  import '@thoughtfox/toolkit/layout/compositions/action-cards.css';
  import { Wrapper } from '@thoughtfox/toolkit/layout';
  import kitchen from './kitchen.jpg';
  import stage from './stage.jpg';
  import bar from './bar.jpg';
</script>

<svelte:head>
  <title>Full-height action cards | Playground patterns</title>
</svelte:head>

<h1 class="visually-hidden">Full-height action cards</h1>
<nav id="actions" class="action-cards" aria-label="Signal Radio Club">
  <a href="#kitchen">
    <img src={kitchen} alt="" />
    <strong>Kitchen</strong>
    <span>View menu</span>
  </a>
  <a href="/patterns/poster-programme#shows">
    <img src={stage} alt="" />
    <strong>Live room</strong>
    <span>What’s on</span>
  </a>
  <a href="#bar">
    <img src={bar} alt="" />
    <strong>Bar</strong>
    <span>See drinks</span>
  </a>
</nav>

<Wrapper>
  <section id="kitchen">
    <h2>Kitchen</h2>
    <p>Charred leeks with romesco</p>
    <p>Flat iron steak with chimichurri</p>
    <p>Roast squash with smoked chilli butter</p>
    <a href="#actions">Back to cards ↑</a>
  </section>
  <section id="bar">
    <h2>Bar</h2>
    <p>House pale ale</p>
    <p>Mezcal and pink grapefruit</p>
    <p>Alcohol-free ginger spritz</p>
    <a href="#actions">Back to cards ↑</a>
  </section>
</Wrapper>

<style>
  section {
    display: grid;
    gap: var(--space-s);
    padding-block: var(--space-xl);
    border-block-start: var(--stroke-solid);
  }
</style>
