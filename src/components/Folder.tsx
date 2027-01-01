import '../styles/folder.css'

function NoteCard({ index }: { index: number }) {
  return (
    <span className="music-card">
      <svg viewBox="0 0 100 132" fill="currentColor">
        <path
          d="M10 10h19m42 0h19M10 102h80m-80 6h80m-80 6h80"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <circle cx="50" cy="10" r="2" />
        {index === 1 ? (
          <>
            <path d="M34 59V27l39-8v33h-4V29l-31 6v24Z" />
            <ellipse cx="29" cy="60" rx="10" ry="7" transform="rotate(-25 29 60)" />
            <ellipse cx="64" cy="53" rx="10" ry="7" transform="rotate(-25 64 53)" />
          </>
        ) : (
          <>
            <ellipse cx="43" cy="57" rx="13" ry="9" transform="rotate(-25 43 57)" />
            <path d="M51 56V18h4v38Z" />
            {!index && <path d="M54 18q3 7 11 13q11 10 0 24q5-13-4-18l-7-3Z" />}
          </>
        )}
      </svg>
    </span>
  )
}

function Cover() {
  return (
    <svg className="folder-cover" viewBox="0 0 380 234" fill="none">
      <defs>
        <linearGradient id="titanium" x1="0" y1="0" x2=".42" y2="1">
          <stop stopColor="#595a5c" />
          <stop offset=".45" stopColor="#303133" />
          <stop offset="1" stopColor="#18191a" />
        </linearGradient>
        <linearGradient id="rim" x2=".12" y2="1">
          <stop stopColor="#ccc" />
          <stop offset=".44" stopColor="#717274" />
          <stop offset="1" stopColor="#414244" />
        </linearGradient>
        <pattern id="perforations" width="7" height="7" patternUnits="userSpaceOnUse">
          <circle cx="3" cy="3" r="1.1" fill="#060606" />
        </pattern>
        <path
          id="folder-face"
          d="M6 57Q6 35 29 35H113C150 35 156 6 191 6H352Q374 6 374 29V200Q374 223 351 223H29Q6 223 6 200Z"
        />
        <path
          id="folder-seam"
          d="M21 184V63Q21 50 34 50H116C151 50 164 21 191 21H346Q359 21 359 34V194Q359 208 345 208H36Q21 208 21 194Z"
        />
      </defs>
      <use
        href="#folder-face"
        stroke="#151515"
        strokeWidth="5"
        transform="translate(0 6)"
        fill="#444"
      />
      <use href="#folder-face" fill="url(#titanium)" stroke="url(#rim)" strokeWidth="3" />
      <use href="#folder-face" fill="url(#perforations)" opacity=".42" />
      <g strokeWidth="5" strokeLinecap="round" strokeDasharray=".01 10.1">
        <use href="#folder-seam" stroke="#858587" />
        <use href="#folder-seam" className="led-run" stroke="white" />
      </g>
      <g transform="translate(190 119)" strokeLinecap="round">
        <circle r="65" fill="#1c1c1d" stroke="#666" strokeWidth="1.5" />
        <circle r="58" stroke="#070708" strokeWidth="9" />
        <g stroke="#fafafa" strokeWidth="7" className="led-ring">
          <path d="M-50 29A58 58 0 0 1 -18 -55M-4 -58A58 58 0 0 1 57 -10M55 17A58 58 0 0 1 19 55" />
        </g>
        <path stroke="var(--lamp)" strokeWidth="7" d="M5 58A58 58 0 0 1 -39 43" />
        {[12, 26, 48, 29, 60, 37, 18].map((h, i) => (
          <path
            className="meter-led"
            d={'M' + (i - 3) * 10 + ' ' + -h / 2 + 'v' + h}
            stroke="white"
            strokeWidth="5"
            key={i}
            style={{ animationDelay: -i * 0.22 + 's' }}
          />
        ))}
      </g>
      <g stroke="white" strokeLinecap="round" strokeWidth="6">
        <path d="M48 80h34m12 0h9M276 175h8m12 0h36" />
      </g>
      <g stroke="var(--lamp)" strokeWidth="6" strokeLinecap="round" strokeDasharray=".01 10">
        <path d="M303 61h21m-26 9h31m-26 9h21" />
      </g>
      <g fill="#111" stroke="#666" strokeWidth="2">
        <circle cx="52" cy="175" r="7" />
        <circle cx="328" cy="125" r="7" />
      </g>
      <path d="M49 178l6-6m270-44 6-6" stroke="#aaa" strokeWidth="2" />
    </svg>
  )
}

export function GlyphFolder({ open }: { open: () => void }) {
  return (
    <button className="glyph-folder" aria-label="Импортировать запись" onClick={open}>
      <span className="folder-stage" aria-hidden>
        <svg className="folder-back" viewBox="0 0 380 300">
          <path
            d="M8 32Q8 8 34 8H122Q140 8 155 23L174 43H347Q372 43 372 69V267H8Z"
            fill="#2c2d2e"
            stroke="#999"
            strokeWidth="3"
          />
          <path
            d="M36 29H114"
            stroke="#fff"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray=".01 11"
          />
          <rect x="17" y="58" width="346" height="180" rx="20" fill="#9d9d9a" />
          <rect x="22" y="68" width="336" height="180" rx="20" fill="#eee" />
        </svg>
        <span className="folder-files">
          {[0, 1, 2].map((n) => (
            <NoteCard key={n} index={n} />
          ))}
        </span>
        <Cover />
      </span>
    </button>
  )
}
