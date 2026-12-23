package com.example.shop.points;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PointsService {

    /** What customers can buy with their points. */
    public enum Voucher {
        COFFEE(200),
        LUNCH(900);

        private final int price;

        Voucher(int price) {
            this.price = price;
        }
    }

    private final JdbcTemplate jdbc;

    public PointsService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Pays for a voucher with points of the customer who is signed in. False if there are too few. */
    @Transactional
    public boolean buyVoucher(long customerId, Voucher voucher) {
        Integer points =
                jdbc.queryForObject("SELECT points FROM customers WHERE id = ?", Integer.class, customerId);
        if (points == null || points < voucher.price) {
            return false;
        }
        jdbc.update("UPDATE customers SET points = ? WHERE id = ?", points - voucher.price, customerId);
        jdbc.update("INSERT INTO vouchers (customer_id, kind) VALUES (?, ?)", customerId, voucher.name());
        return true;
    }
}
