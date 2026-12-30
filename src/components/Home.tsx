import { version } from '../../package.json'
import {
  ArrowUpRight,
  AudioLines,
  ChevronRight,
  Cpu,
  FolderOpen,
  Plus,
  Settings2,
  Trash2,
} from 'lucide-react'
import type { Recent } from '../services/projects'
import logo from '../../assets/branding/logo.svg'
import logoDark from '../../assets/branding/logo-dark.svg'
import cassette from '../../assets/images/cassette.svg'
import { Mark, Tool } from './ui'
import '../styles/home.css'
type Props = {
  piano: boolean
  items: Recent[]
  create: () => void
  open: () => void
  settings: () => void
  models: () => void
  resume: (id: string) => void
  remove: (item: Recent) => void
}
export default function Home({
  piano,
  items,
  create,
  open,
  settings,
  models,
  resume,
  remove,
}: Props) {
  return (
    <main className="home">
      <nav>
        <Mark />
        <b>NOTA</b>
        <span className="nav-rule" />
        <span className="caption">Студия транскрипции</span>
        <div className="grow" />
        <button className="models-button" onClick={models}>
          <Cpu />
          Модели
          <i className="status-dot" />
        </button>
        <Tool label="Настройки" onClick={settings}>
          <Settings2 />
        </Tool>
      </nav>
      <div className="home-inner">
        <section className="deck">
          <div className="deck-info">
            <div className="wordmark">
              <img className="night" src={logo} alt="NOTA" />
              <img className="day" src={logoDark} alt="NOTA" />
            </div>
            <h1>Из аудио в ноты, табы и MIDI</h1>
            <div className="deck-actions">
              <button className="primary" onClick={open}>
                <FolderOpen />
                Открыть файл
              </button>
              <button className="quiet" onClick={create}>
                <Plus />
                Новый проект
              </button>
            </div>
            <p className="drop-copy">Или перетащите сюда запись или проект .nota</p>
          </div>
          <button className="cassette" aria-label="Импортировать запись" onClick={open}>
            <img src={cassette} alt="" />
          </button>
        </section>
        <section className="recent">
          <header>
            <h2>Недавние проекты</h2>
            <span className="counter">{String(items.length).padStart(2, '0')}</span>
            <div className="grow" />
            <button className="text-button" onClick={open}>
              Открыть с диска
              <ArrowUpRight />
            </button>
          </header>
          {!items.length ? (
            <div className="first-run">
              <div className="mini-wave" aria-hidden>
                {Array.from({ length: 29 }, (_, i) => (
                  <i
                    key={i}
                    style={{
                      height:
                        4 + Math.round(Math.abs(Math.cos(i * 0.45) * Math.sin(i * 0.113)) * 8) * 4,
                      animationDelay: i * 16 + 'ms',
                    }}
                  />
                ))}
              </div>
              <div>
                <b>Здесь появятся ваши проекты</b>
                <p>Nota сохраняет изменения на этом компьютере автоматически.</p>
              </div>
            </div>
          ) : (
            items.map((item) => (
              <div key={item.id} className="recent-row">
                <button onClick={() => resume(item.id)}>
                  <AudioLines />
                  <b>{item.title}</b>
                  <small>{item.count} нот</small>
                  <time>
                    {new Date(item.modified).toLocaleString('ru-RU', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </time>
                  <ChevronRight />
                </button>
                <Tool label={'Удалить из недавних — ' + item.title} onClick={() => remove(item)}>
                  <Trash2 />
                </Tool>
              </div>
            ))
          )}
        </section>
      </div>
      <footer>
        <span>
          <i className="status-dot" />
          {piano ? 'Piano CRNN' : 'Basic Pitch'} · CPU
        </span>
        <div className="grow" />
        Локальная обработка
        <span className="nav-rule" />v{version}
      </footer>
    </main>
  )
}
