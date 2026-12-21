# Written for the first version, when there was one currency.
def totals(rows)
  rows.sum { |row| row[:amount] }
end
