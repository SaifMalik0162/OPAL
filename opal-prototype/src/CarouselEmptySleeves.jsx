import { ArrowUpRight, Plus } from "@phosphor-icons/react";
import { carouselSlots } from "./carousel-slots.js";

export function CarouselEmptySleeve({ offset, firstProject = false, buffered = false, create = false, disabled = false, onCreateProject }) {
  const selected = offset === 0;
  const welcome = selected && firstProject;
  const content = <>
    <span className="sleeve-image-wrap sleeve-empty-art" aria-hidden="true">
      <span className="sleeve-empty-emblem"><span className="sleeve-empty-sphere" />{create && <span className="sleeve-empty-plus"><Plus size={17} weight="light" /></span>}</span>
      {welcome && <span className="sleeve-empty-kicker">Your listening room</span>}
    </span>
    <span className="sleeve-meta sleeve-empty-meta">
      {create && <><strong>{welcome ? <>Start your <em>collection</em></> : "New project"}</strong>{welcome ? <span className="sleeve-empty-cta">Create a project<ArrowUpRight size={11} /></span> : <small>Add to your library</small>}</>}
    </span>
  </>;
  return <div className={`sleeve sleeve-placeholder${selected ? " is-selected" : ""}${buffered ? " is-buffered" : ""}${create ? " is-create" : ""}`} data-offset={offset} aria-hidden={buffered || !create || undefined}>
    <div className="library-sleeve-turn"><div className="library-sleeve-face sleeve-empty-face">
      {create ? <button type="button" className="sleeve-empty-action" disabled={disabled} aria-label={welcome ? "Create your first project" : "Create a new project"} onClick={onCreateProject} onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>{content}</button> : content}
    </div></div>
  </div>;
}

export function EmptyProjectCarousel({ onCreateProject }) {
  return <section className="library-screen view-stack" aria-label="Your library">
    <h1 className="library-accessible-title">Your library</h1>
    <div className="carousel-wrap"><div className="sleeve-orbit" role="group" aria-label="Create your first project">
      {carouselSlots([]).map(({ offset, create, key }) => <CarouselEmptySleeve key={key} offset={offset} firstProject create={create} onCreateProject={onCreateProject} />)}
    </div></div>
  </section>;
}
