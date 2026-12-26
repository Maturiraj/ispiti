import { isQuestionTable } from '@/lib/discere/question-table'
import RichText from './RichText'
import styles from './QuestionTable.module.css'

export default function QuestionTable({ table }) {
  if (!isQuestionTable(table)) return <p role="alert">Tablicu nije moguće prikazati: podatci nisu valjani.</p>
  return <div className={styles.scroll} role="region" aria-label={`Tablica: ${table.caption}`} tabIndex={0}>
    <table className={styles.table}>
      <caption><RichText text={table.caption} /></caption>
      <thead><tr>{table.columns.map((column, index) => <th key={index} scope="col"><RichText text={column} /></th>)}</tr></thead>
      <tbody>{table.rows.map((row, index) => <tr key={index}>
        {row.map((cell, column) => column === 0 ? <th key={column} scope="row"><RichText text={cell} /></th> : <td key={column}><RichText text={cell} /></td>)}
      </tr>)}</tbody>
    </table>
  </div>
}
