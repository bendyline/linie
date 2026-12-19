# frozen_string_literal: true

require "open3"
require "sinatra"

DOMAIN = /\A[a-z0-9][a-z0-9.-]{0,252}\z/

# Tells anyone who wants to know when a domain was registered, and where.
get "/whois" do
  domain = params["domain"].to_s.downcase
  halt 400, "That is not a domain" unless DOMAIN.match?(domain)

  output, status = Open3.capture2("timeout 10 whois #{domain} 2>/dev/null")
  halt 502, "The registry did not answer" unless status.success?

  content_type "text/plain"
  output.lines.first(40).join
end
