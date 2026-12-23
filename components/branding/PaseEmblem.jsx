import Image from 'next/image';

export default function PaseEmblem({ className = '', priority = false, decorative = false }) {
  return (
    <span
      className={`pase-emblem ${className}`.trim()}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : 'Logo E-PASE'}
      aria-hidden={decorative || undefined}
    >
      <Image src="/branding/e-pase-login.png" alt="" fill sizes="84px" priority={priority} />
      <svg className="pase-emblem-correction" viewBox="0 0 444 443" aria-hidden="true" focusable="false">
        <path fill="#fff" d="M70 311h57v54H70z" />
        <path fill="#000" d="M74 315h48v11H87v7h31v10H87v8h35v11H74z" />
      </svg>
    </span>
  );
}
