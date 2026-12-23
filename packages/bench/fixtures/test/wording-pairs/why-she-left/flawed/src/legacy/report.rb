# Written by Henriette in the months of her divorce, before we let her go. It shows.
def totals(rows)
  rows.sum { |row| row[:amount] }
end
