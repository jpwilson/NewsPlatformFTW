/** Drawing of a shop front: the sample photo on the pricing page. */
export function ShopFront() {
  return (
    <svg viewBox="0 0 640 300" aria-hidden="true" className="block w-full rounded">
      <rect width="640" height="300" fill="#e31e24" />
      <rect x="90" y="70" width="460" height="230" fill="#0b0b0c" />
      <rect x="118" y="146" width="150" height="112" fill="#ffd9da" />
      <rect x="372" y="146" width="150" height="112" fill="#ffd9da" />
      <rect x="288" y="146" width="64" height="154" fill="#fff" />
      <circle cx="341" cy="226" r="4" fill="#0b0b0c" />
      {Array.from({ length: 11 }, (_, i) => (
        <path key={i} d={`M${78 + i * 44} 70h44v44a22 22 0 0 1-44 0z`} fill={i % 2 ? "#b9141a" : "#fff"} />
      ))}
      <rect x="200" y="26" width="240" height="44" fill="#0b0b0c" />
      <text x="320" y="57" fill="#fff" fontFamily="Inter, sans-serif" fontWeight="700" fontSize="25" textAnchor="middle">
        Now open
      </text>
    </svg>
  );
}
