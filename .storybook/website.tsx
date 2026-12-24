// The default backdrop: a mock web page (a fictional travel journal) with Unsplash photos.
// Plain markup for the stories to sit over; it is not part of the library.
export const photo = (id: string, width: number, height?: number) =>
  `https://images.unsplash.com/photo-${id}?w=${width}${height ? `&h=${height}` : ""}&q=70&auto=format&fit=crop`;

const stories = [
  { id: "1501785888041-af3ef285b470", tag: "Dolomites", title: "Rowing out before the crowds", meta: "8 min read" },
  { id: "1504280390367-361c6d9f38f4", tag: "Gear", title: "A week of sleeping under canvas", meta: "12 min read" },
  { id: "1500530855697-b586d89ba3ee", tag: "Road trip", title: "Desert roads, and no plan at all", meta: "6 min read" },
];

const kit = [
  { name: "Enamel camp mug", price: "$24", colour: "#e86f3a" },
  { name: "Merino trail blanket", price: "$120", colour: "#2f5d50" },
  { name: "Folded map set", price: "$18", colour: "#f2c14e" },
  { name: "Pour-over kit", price: "$46", colour: "#3a6ea5" },
];

const places = [
  { id: "1493246507139-91e8fad9978e", name: "Moraine Lake", where: "Canada" },
  { id: "1506905925346-21bda4d32df4", name: "Above the clouds", where: "Swiss Alps" },
  { id: "1469474968028-56623f02e42e", name: "Misty highlands", where: "Scotland" },
  { id: "1517760444937-f6397edcbbcd", name: "Hidden falls", where: "Iceland" },
];

const copy = "Slow travel is less about where you go and more about how long you stay. "
  + "We pack light, walk early, and let the weather decide the rest of the day.";

export const website = (
  <div className="site">
    <header className="site-nav">
      <strong className="site-logo">Northbound</strong>
      <span>Journal</span><span>Places</span><span>Guides</span><span>Shop</span>
      <span className="site-pill">Subscribe</span>
    </header>

    <section className="site-hero" style={{ backgroundImage: `url(${photo("1476514525535-07fb3b4ae5f1", 1800)})` }}>
      <p className="site-kicker">Issue 14 · Alpine lakes</p>
      <h1>Slow mornings on still water</h1>
      <p>Six lakes, one wooden boat and the quiet hour before the first bus arrives.</p>
    </section>

    <section className="site-lead">
      <h2>From the editor</h2>
      <p>{copy} This issue follows the shoreline from the Dolomites to the Rockies, with notes on where to sleep, what to carry and when to turn back.</p>
      <p>{copy}</p>
    </section>

    <section className="site-section">
      <h2>Latest stories</h2>
      <div className="site-cards">
        {stories.map(s => <article className="site-card" key={s.id}>
          <img src={photo(s.id, 800)} alt="" />
          <span className="site-tag">{s.tag}</span>
          <h3>{s.title}</h3>
          <p>{s.meta}</p>
        </article>)}
      </div>
    </section>

    <section className="site-quote" style={{ backgroundImage: `url(${photo("1519681393784-d120267933ba", 1800)})` }}>
      <blockquote>“The best camp is the one where you forget to check the time.”</blockquote>
      <p>— Field notes, night four</p>
    </section>

    <section className="site-section">
      <h2>Field kit</h2>
      <div className="site-kit">
        {kit.map(k => <div className="site-product" key={k.name} style={{ background: k.colour }}>
          <span>{k.name}</span><strong>{k.price}</strong>
        </div>)}
      </div>
    </section>

    <section className="site-section">
      <h2>Places we keep coming back to</h2>
      <div className="site-places">
        {places.map(p => <figure key={p.id}>
          <img src={photo(p.id, 600)} alt="" />
          <figcaption><strong>{p.name}</strong> {p.where}</figcaption>
        </figure>)}
      </div>
    </section>

    <section className="site-news">
      <h2>One letter a month. No noise.</h2>
      <p>Routes, packing lists and the occasional recipe, straight to your inbox.</p>
      <span className="site-field">you@example.com</span>
    </section>

    <footer className="site-footer">
      <strong className="site-logo">Northbound</strong>
      <span>About</span><span>Contributors</span><span>Advertise</span><span>Contact</span>
      <small>A mock page for the liquid-glazz stories. Photos from Unsplash.</small>
    </footer>
  </div>
);
