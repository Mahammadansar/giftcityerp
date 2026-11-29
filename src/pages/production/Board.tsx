import { Link } from "react-router-dom"
import { customerName, formatDate, isOverdue, todayISO } from "../../domain.ts"
import { useBooks } from "../../store.tsx"
import type { Order, OrderStage } from "../../types.ts"

const COLUMNS: { title: string; stages: OrderStage[] }[] = [
  { title: "Incoming", stages: ["confirmed"] },
  { title: "Design", stages: ["design", "artwork_approved"] },
  { title: "On the floor", stages: ["materials", "production"] },
  { title: "Quality", stages: ["qc"] },
  { title: "Packing", stages: ["packing"] },
  { title: "Dispatch", stages: ["ready", "out_for_delivery"] },
]

function queueFor(role: string, orders: Order[]) {
  if (role === "designer") return orders.filter((order) => order.stage === "design" || order.stage === "artwork_approved")
  if (role === "production_staff") return orders.filter((order) => ["materials", "production", "qc", "packing"].includes(order.stage))
  return orders.filter((order) => order.stage !== "delivered")
}

export function Board() {
  const { db, user } = useBooks()
  const today = todayISO()
  const orders = queueFor(user.role, db.orders)
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Workflow</h1>
          <p className="sub">Each card is one order. Open it to move a single product line.</p>
        </div>
      </header>
      <div className="board">
        {COLUMNS.map((column) => {
          const cards = orders.filter((order) => column.stages.includes(order.stage))
          return (
            <section key={column.title} className="board-col">
              <h2>{column.title} · {cards.length}</h2>
              {cards.map((order) => (
                <Link key={order.id} className="job-card" to={`/production/orders/${order.id}`}>
                  <strong>{order.id}</strong>
                  <span>{customerName(db, order.customerId)}</span>
                  <span className="muted">{order.items.length} products · {order.productionTeam}</span>
                  <span className={isOverdue(order, today) ? "late" : "muted"}>{formatDate(order.deliveryDate)}</span>
                </Link>
              ))}
            </section>
          )
        })}
      </div>
    </div>
  )
}
